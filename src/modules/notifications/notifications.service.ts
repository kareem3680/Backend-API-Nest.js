import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { t } from '@nestjs/i18n';
import { Outbox } from '@nestjs/outbox';
import { plainToInstance } from 'class-transformer';
import type { EntityManager } from 'typeorm';
import {
  NotificationsRepository,
  type NotificationTargets,
} from './repository/notifications.repository.js';
import { Notification } from './entities/notification.entity.js';
import { NotificationCache } from './cache/notification.cache.js';
import { CreateNotificationDto } from './dto/create-notification.dto.js';
import { NotificationResponseDto } from './dto/notification-response.dto.js';
import { PaginationDto } from '../../common/dto/pagination.dto.js';
import { PaginatedResponseDto } from '../../common/dto/paginated-response.dto.js';
import { SocketGateway } from '../../shared/socket/socket.gateway.js';
import { LoggerService } from '../../common/utils/logger.util.js';
import { SOCKET_EVENTS } from '../../shared/socket/constants/socket.constants.js';
import { NotificationRecipient } from './interfaces/notification-recipient.interface.js';
import {
  NOTIFICATION_CREATED,
  NotificationCreatedPayload,
} from './consumers/notification-delivery.consumer.js';

@Injectable()
export class NotificationsService {
  private readonly logger = new LoggerService('notifications');

  constructor(
    private notificationsRepository: NotificationsRepository,
    private socketGateway: SocketGateway,
    private notificationCache: NotificationCache,
    private outbox: Outbox<EntityManager>,
  ) {}

  async createNotification(
    createDto: CreateNotificationDto,
    userId: string,
    senderCompanyId: string | null,
  ): Promise<NotificationResponseDto> {
    const notification = await this.notificationsRepository.createWithTargets(
      await this.toNotification(createDto, userId, senderCompanyId),
      this.targetsOf(createDto),
    );

    await this.invalidateRecipients(notification);

    this.logger.info('Notification created', { id: notification.id });

    return plainToInstance(NotificationResponseDto, notification, {
      excludeExtraneousValues: true,
    });
  }

  async createAndSendNotification(
    createDto: CreateNotificationDto,
    userId: string,
    senderCompanyId: string | null,
  ): Promise<NotificationResponseDto> {
    const notification = await this.notificationsRepository.createWithTargets(
      await this.toNotification(createDto, userId, senderCompanyId),
      this.targetsOf(createDto),
      (manager, created) =>
        this.outbox.add<NotificationCreatedPayload>(manager, {
          topic: NOTIFICATION_CREATED,
          payload: { notificationId: created.id },
        }),
    );
    this.outbox.notify();

    await this.invalidateRecipients(notification);

    this.logger.info('Notification created and queued for delivery', {
      id: notification.id,
    });

    return plainToInstance(NotificationResponseDto, notification, {
      excludeExtraneousValues: true,
    });
  }

  async getUserNotifications(
    recipient: NotificationRecipient,
    paginationDto: PaginationDto,
    query: Record<string, unknown>,
  ): Promise<PaginatedResponseDto<NotificationResponseDto>> {
    const plainPagination = {
      page: paginationDto.page,
      limit: paginationDto.limit,
      sort: paginationDto.sort,
      fields: paginationDto.fields,
      keyword: paginationDto.keyword,
      from: paginationDto.from,
      to: paginationDto.to,
    };

    const combinedQuery = { ...plainPagination, ...query };

    const cacheKey = await this.notificationCache.userNotificationsKey(
      recipient,
      combinedQuery,
    );
    const cached =
      await this.notificationCache.get<
        PaginatedResponseDto<NotificationResponseDto>
      >(cacheKey);
    if (cached) {
      return cached;
    }

    const result = await this.notificationsRepository.findUserNotifications(
      combinedQuery,
      recipient,
    );

    await this.notificationCache.set(cacheKey, result, 300);

    this.logger.info('Fetched user notifications', {
      userId: recipient.userId,
    });

    return result;
  }

  async getUnreadCount(recipient: NotificationRecipient): Promise<number> {
    const cacheKey = await this.notificationCache.unreadCountKey(recipient);
    const cached = await this.notificationCache.get<number>(cacheKey);
    if (cached !== null) {
      return cached;
    }

    const count = await this.notificationsRepository.countUnread(recipient);

    await this.notificationCache.set(cacheKey, count, 60);

    return count;
  }

  async markAsRead(
    notificationId: string,
    recipient: NotificationRecipient,
  ): Promise<NotificationResponseDto> {
    const notification = await this.notificationsRepository.markAsRead(
      notificationId,
      recipient,
    );

    if (!notification) {
      throw new NotFoundException(t('errors.notification.notFound'));
    }

    await this.notificationCache.invalidateUsers([recipient.userId]);

    this.socketGateway.emitToUser(
      recipient.userId,
      SOCKET_EVENTS.NOTIFICATION_READ,
      { notificationId },
    );

    this.logger.info('Notification marked as read', {
      notificationId,
      userId: recipient.userId,
    });

    const dto = plainToInstance(NotificationResponseDto, notification, {
      excludeExtraneousValues: true,
    });
    dto.status = 'read';
    return dto;
  }

  async markAllAsRead(
    recipient: NotificationRecipient,
  ): Promise<{ modifiedCount: number }> {
    const result = await this.notificationsRepository.markAllAsRead(recipient);

    await this.notificationCache.invalidateUsers([recipient.userId]);

    this.socketGateway.emitToUser(
      recipient.userId,
      SOCKET_EVENTS.NOTIFICATIONS_READ,
      { all: true },
    );

    this.logger.info('All notifications marked as read', {
      userId: recipient.userId,
      modifiedCount: result.modifiedCount,
    });

    return result;
  }

  /**
   * A company member sends within their company. A global sender names the company in
   * `companyId`, which role targets need: roles are matched within that company.
   */
  private async toNotification(
    {
      title,
      message,
      refId,
      module,
      importance,
      companyId,
      toRole,
    }: CreateNotificationDto,
    fromUserId: string,
    senderCompanyId: string | null,
  ): Promise<Partial<Notification>> {
    const targetCompanyId = senderCompanyId ?? companyId ?? null;
    if (!targetCompanyId && toRole?.length) {
      throw new BadRequestException(t('errors.notification.companyRequired'));
    }
    if (
      targetCompanyId &&
      targetCompanyId !== senderCompanyId &&
      !(await this.notificationsRepository.companyExists(targetCompanyId))
    ) {
      throw new NotFoundException(t('errors.company.notFound'));
    }
    return {
      title,
      message,
      refId,
      module,
      importance,
      fromUserId,
      companyId: targetCompanyId,
    };
  }

  private targetsOf(createDto: CreateNotificationDto): NotificationTargets {
    return { toUser: createDto.toUser ?? [], toRole: createDto.toRole ?? [] };
  }

  private async invalidateRecipients(
    notification: Notification,
  ): Promise<void> {
    await this.notificationCache.invalidateUsers(notification.toUser ?? []);
    if (notification.companyId && notification.toRole?.length) {
      await this.notificationCache.invalidateCompany(notification.companyId);
    }
  }
}
