import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
import { NotificationsGateway } from './gateways/notifications.gateway.js';
import { NotificationsRepository } from './repository/notifications.repository.js';
import { NotificationCache } from './cache/notification.cache.js';
import { Notification } from './entities/notification.entity.js';
import { NotificationRead } from './entities/notification-read.entity.js';
import { NotificationTargetUser } from './entities/notification-target-user.entity.js';
import { NotificationTargetRole } from './entities/notification-target-role.entity.js';
import { UsersRepository } from '../identity/users/repository/users.repository.js';
import { User } from '../identity/entities/user.entity.js';
import { UserFcmToken } from '../identity/entities/user-fcm-token.entity.js';
import { Company } from '../identity/entities/company.entity.js';
import { NotificationPolicy } from './policies/notification.policy.js';
import { NotificationDeliveryConsumer } from './consumers/notification-delivery.consumer.js';
import { NotificationRetentionJob } from './jobs/notification-retention.job.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Notification,
      NotificationRead,
      NotificationTargetUser,
      NotificationTargetRole,
      User,
      UserFcmToken,
      Company,
    ]),
  ],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    NotificationsGateway,
    NotificationsRepository,
    NotificationCache,
    UsersRepository,
    NotificationPolicy,
    NotificationDeliveryConsumer,
    NotificationRetentionJob,
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}
