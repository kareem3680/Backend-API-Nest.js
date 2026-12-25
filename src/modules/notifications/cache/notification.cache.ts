import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { CacheService } from '../../../shared/cache/cache.service.js';
import { LoggerService } from '../../../common/utils/logger.util.js';
import { NotificationRecipient } from '../interfaces/notification-recipient.interface.js';

// Must outlive every entry cached under a version, so an expired version never resurrects stale entries.
const VERSION_TTL_SECONDS = 3600;
const GLOBAL_VERSION_KEY = 'notifications:version:global';

@Injectable()
export class NotificationCache {
  private readonly logger = new LoggerService('notification-cache');

  constructor(private cacheService: CacheService) {}

  private userVersionKey(userId: string): string {
    return `notifications:version:user:${userId}`;
  }

  private companyVersionKey(companyId: string): string {
    return `notifications:version:company:${companyId}`;
  }

  private async buildScope(recipient: NotificationRecipient): Promise<string> {
    const [userVersion, companyVersion, globalVersion] = await Promise.all([
      this.cacheService.get<string>(this.userVersionKey(recipient.userId)),
      recipient.companyId
        ? this.cacheService.get<string>(
            this.companyVersionKey(recipient.companyId),
          )
        : null,
      this.cacheService.get<string>(GLOBAL_VERSION_KEY),
    ]);

    return [
      recipient.userId,
      recipient.role,
      recipient.companyId ?? 'global',
      userVersion ?? '0',
      companyVersion ?? '0',
      globalVersion ?? '0',
    ].join(':');
  }

  /**
   * The key names the versions current now. Build it before reading the database and store the
   * result under it: data read before an invalidation then stays under the old version.
   */
  async userNotificationsKey(
    recipient: NotificationRecipient,
    query: Record<string, unknown>,
  ): Promise<string> {
    const sortedQuery = Object.fromEntries(
      Object.entries(query).sort(([a], [b]) => (a < b ? -1 : 1)),
    );
    return `notifications:user:${await this.buildScope(recipient)}:${JSON.stringify(sortedQuery)}`;
  }

  /** As `userNotificationsKey`. */
  async unreadCountKey(recipient: NotificationRecipient): Promise<string> {
    return `notifications:unread:${await this.buildScope(recipient)}`;
  }

  get<T>(key: string): Promise<T | null> {
    return this.cacheService.get<T>(key);
  }

  async set(key: string, value: unknown, ttl: number): Promise<void> {
    await this.cacheService.set(key, value, ttl);
  }

  async invalidateUsers(userIds: string[]): Promise<void> {
    await Promise.all(
      [...new Set(userIds)].map((userId) =>
        this.cacheService.set(
          this.userVersionKey(userId),
          randomUUID(),
          VERSION_TTL_SECONDS,
        ),
      ),
    );
    this.logger.debug('Invalidated notification cache for users', {
      count: userIds.length,
    });
  }

  async invalidateAll(): Promise<void> {
    await this.cacheService.set(
      GLOBAL_VERSION_KEY,
      randomUUID(),
      VERSION_TTL_SECONDS,
    );
    this.logger.debug('Invalidated the whole notification cache');
  }

  async invalidateCompany(companyId: string): Promise<void> {
    await this.cacheService.set(
      this.companyVersionKey(companyId),
      randomUUID(),
      VERSION_TTL_SECONDS,
    );
    this.logger.debug('Invalidated notification cache for company', {
      companyId,
    });
  }
}
