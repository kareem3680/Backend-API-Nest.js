import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { LocksContext, OnOneInstance, WithoutOverlapping } from '@nestjs/locks';
import { NotificationsRepository } from '../repository/notifications.repository.js';
import { NotificationCache } from '../cache/notification.cache.js';
import { LoggerService } from '../../../common/utils/logger.util.js';
import { AppMetrics } from '../../../shared/observability/app-metrics.service.js';

export const NOTIFICATION_RETENTION_DAYS = 90;
const DELETE_BATCH_SIZE = 1000;

@Injectable()
export class NotificationRetentionJob {
  private readonly logger = new LoggerService('notifications');

  constructor(
    private readonly notificationsRepository: NotificationsRepository,
    private readonly locksContext: LocksContext,
    private readonly metrics: AppMetrics,
    private readonly notificationCache: NotificationCache,
  ) {}

  // Read or unread alike; batches keep each DELETE short.
  @Cron('0 3 * * *', { name: 'notification-retention', timeZone: 'UTC' })
  @OnOneInstance({ key: 'notifications:retention' })
  @WithoutOverlapping()
  async purgeOldNotifications(): Promise<number> {
    let deleted = 0;
    for (;;) {
      if (this.locksContext.signal?.aborted) {
        this.logger.warn('Notification retention stopped: lock lost', {
          deleted,
        });
        return deleted;
      }

      const batch = await this.notificationsRepository.deleteOlderThan(
        NOTIFICATION_RETENTION_DAYS,
        DELETE_BATCH_SIZE,
      );
      deleted += batch;
      this.metrics.notificationsDeleted(batch);
      if (batch < DELETE_BATCH_SIZE) {
        break;
      }
    }

    if (deleted > 0) {
      await this.notificationCache.invalidateAll();
    }
    this.logger.info('Old notifications deleted', {
      deleted,
      olderThanDays: NOTIFICATION_RETENTION_DAYS,
    });
    return deleted;
  }
}
