import { Injectable } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import { plainToInstance } from 'class-transformer';
import { NotificationsRepository } from '../repository/notifications.repository.js';
import { NotificationResponseDto } from '../dto/notification-response.dto.js';
import { Notification } from '../entities/notification.entity.js';
import { UsersRepository } from '../../identity/users/repository/users.repository.js';
import { User } from '../../identity/entities/user.entity.js';
import { SocketGateway } from '../../../shared/socket/socket.gateway.js';
import { PushSender } from '../../../shared/push/push-sender.js';
import { SOCKET_EVENTS } from '../../../shared/socket/constants/socket.constants.js';
import { LoggerService } from '../../../common/utils/logger.util.js';
import { AppMetrics } from '../../../shared/observability/app-metrics.service.js';

export const NOTIFICATION_CREATED = 'notification.created';

export interface NotificationCreatedPayload {
  notificationId: string;
}

@Injectable()
export class NotificationDeliveryConsumer {
  private readonly logger = new LoggerService('notifications');

  constructor(
    private readonly notificationsRepository: NotificationsRepository,
    private readonly usersRepository: UsersRepository,
    private readonly socketGateway: SocketGateway,
    private readonly pushSender: PushSender,
    private readonly metrics: AppMetrics,
  ) {}

  @OnOutboxMessage(NOTIFICATION_CREATED, { consumer: 'notification-socket' })
  async emitToSockets({
    notificationId,
  }: NotificationCreatedPayload): Promise<void> {
    const delivery = await this.load(notificationId);
    if (!delivery) {
      return;
    }

    const dto = plainToInstance(
      NotificationResponseDto,
      delivery.notification,
      { excludeExtraneousValues: true },
    );
    for (const user of delivery.recipients) {
      this.socketGateway.emitToUser(
        user.id,
        SOCKET_EVENTS.NEW_NOTIFICATION,
        dto,
      );
    }

    this.metrics.notificationDeliveries(
      'socket',
      'delivered',
      delivery.recipients.length,
    );
    this.logger.info('Notification emitted to sockets', {
      id: notificationId,
      recipients: delivery.recipients.length,
    });
  }

  // Push failures are logged, not retried: a retry would push again to devices that already got it.
  @OnOutboxMessage(NOTIFICATION_CREATED, { consumer: 'notification-push' })
  async sendPush({
    notificationId,
  }: NotificationCreatedPayload): Promise<void> {
    if (!this.pushSender.isEnabled()) {
      return;
    }

    const delivery = await this.load(notificationId);
    if (!delivery) {
      return;
    }

    const { notification, recipients } = delivery;
    const result = await this.pushSender.sendToUsers(
      await this.usersRepository.findPushRecipients(
        recipients.map((user) => user.id),
      ),
      notification.title,
      notification.message,
      {
        notificationId: notification.id,
        module: notification.module,
        importance: notification.importance,
      },
    );

    const invalidByUser = new Map<string, string[]>();
    for (const [token, userId] of result.invalidTokens) {
      invalidByUser.set(userId, [...(invalidByUser.get(userId) ?? []), token]);
    }
    for (const [userId, tokens] of invalidByUser) {
      try {
        await this.usersRepository.removeFcmTokens(userId, tokens);
        this.metrics.pushTokensRemoved(tokens.length);
      } catch (error) {
        this.logger.error('Failed to remove invalid FCM tokens', {
          error: (error as Error).message,
        });
      }
    }

    this.metrics.notificationDeliveries('push', 'delivered', result.success);
    this.metrics.notificationDeliveries('push', 'failed', result.failed);
    this.logger.info('Notification pushed', {
      id: notificationId,
      fcmSuccess: result.success,
      fcmFailed: result.failed,
      fcmInvalid: result.invalidTokens.size,
    });
  }

  // Recipients are resolved again here, within the notification's own company, never from the message.
  private async load(
    notificationId: string,
  ): Promise<{ notification: Notification; recipients: User[] } | null> {
    const notification =
      await this.notificationsRepository.findWithTargets(notificationId);
    if (!notification) {
      return null;
    }

    const { toUser, toRole, companyId } = notification;
    const recipients = new Map<string, User>();

    if (toUser && toUser.length > 0) {
      for (const user of await this.usersRepository.findUsersByIds(
        toUser,
        companyId,
      )) {
        recipients.set(user.id, user);
      }
    }

    if (toRole && toRole.length > 0 && companyId) {
      for (const user of await this.usersRepository.findUsersByRoles(
        toRole,
        companyId,
      )) {
        recipients.set(user.id, user);
      }
    }

    return { notification, recipients: [...recipients.values()] };
  }
}
