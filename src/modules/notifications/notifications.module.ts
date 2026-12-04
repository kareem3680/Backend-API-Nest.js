import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
import { NotificationsRepository } from './repository/notifications.repository.js';
import { NotificationCache } from './cache/notification.cache.js';
import { Notification } from './entities/notification.entity.js';
import { NotificationRead } from './entities/notification-read.entity.js';
import { UsersRepository } from '../identity/users/repository/users.repository.js';
import { User } from '../identity/entities/user.entity.js';
import { NotificationPolicy } from './policies/notification.policy.js';
import { NotificationDeliveryConsumer } from './consumers/notification-delivery.consumer.js';
import { NotificationRetentionJob } from './jobs/notification-retention.job.js';

@Module({
  imports: [TypeOrmModule.forFeature([Notification, NotificationRead, User])],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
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
