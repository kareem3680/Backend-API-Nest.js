import { Injectable, NotFoundException } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { plainToInstance } from 'class-transformer';
import type { EntityManager } from 'typeorm';
import { NotificationsRepository } from './repository/notifications.repository.js';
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
    companyId: string | null,
  ): Promise<NotificationResponseDto> {
    const notification = await this.notificationsRepository.create({
      ...createDto,
      fromUserId: userId,
      companyId,
    });

    await this.invalidateRecipients(createDto, companyId);

    this.logger.info('Notification created', { id: notification.id });

    return plainToInstance(NotificationResponseDto, notification, {
      excludeExtraneousValues: true,
    });
  }

  async createAndSendNotification(
    createDto: CreateNotificationDto,
    userId: string,
    companyId: string | null,
  ): Promise<NotificationResponseDto> {
    const notification = await this.notificationsRepository.createInTransaction(
      { ...createDto, fromUserId: userId, companyId },
      (manager, created) =>
        this.outbox.add<NotificationCreatedPayload>(manager, {
          topic: NOTIFICATION_CREATED,
          payload: { notificationId: created.id },
        }),
    );
    this.outbox.notify();

    await this.invalidateRecipients(createDto, companyId);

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
      searchFields: paginationDto.searchFields,
      from: paginationDto.from,
      to: paginationDto.to,
      populate: paginationDto.populate,
    };

    const combinedQuery = { ...plainPagination, ...query };

    const cached = await this.notificationCache.getUserNotifications(
      recipient,
      combinedQuery,
    );
    if (cached) {
      return cached;
    }

    const result = await this.notificationsRepository.findUserNotifications(
      combinedQuery,
      recipient,
    );

    await this.notificationCache.setUserNotifications(
      recipient,
      combinedQuery,
      result,
      300,
    );

    this.logger.info('Fetched user notifications', {
      userId: recipient.userId,
    });

    return result;
  }

  async getUnreadCount(recipient: NotificationRecipient): Promise<number> {
    const cached = await this.notificationCache.getUnreadCount(recipient);
    if (cached !== null) {
      return cached;
    }

    const count = await this.notificationsRepository.countUnread(recipient);

    await this.notificationCache.setUnreadCount(recipient, count, 60);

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
      throw new NotFoundException(
        "Notification not found or you don't have permission",
      );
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

    return plainToInstance(NotificationResponseDto, notification, {
      excludeExtraneousValues: true,
    });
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

  private async invalidateRecipients(
    createDto: CreateNotificationDto,
    companyId: string | null,
  ): Promise<void> {
    await this.notificationCache.invalidateUsers(createDto.toUser ?? []);
    if (companyId && createDto.toRole && createDto.toRole.length > 0) {
      await this.notificationCache.invalidateCompany(companyId);
    }
  }
}
