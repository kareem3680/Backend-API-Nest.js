import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { CacheService } from '../../../shared/cache/cache.service.js';
import { LoggerService } from '../../../common/utils/logger.util.js';
import { PaginatedResponseDto } from '../../../common/dto/paginated-response.dto.js';
import { NotificationResponseDto } from '../dto/notification-response.dto.js';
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

  private async buildUserNotificationsKey(
    recipient: NotificationRecipient,
    query: Record<string, unknown>,
  ): Promise<string> {
    const sortedQuery = Object.keys(query)
      .sort()
      .reduce(
        (obj, key) => {
          obj[key] = query[key];
          return obj;
        },
        {} as Record<string, unknown>,
      );

    return `notifications:user:${await this.buildScope(recipient)}:${JSON.stringify(sortedQuery)}`;
  }

  private async buildUnreadCountKey(
    recipient: NotificationRecipient,
  ): Promise<string> {
    return `notifications:unread:${await this.buildScope(recipient)}`;
  }

  async getUserNotifications(
    recipient: NotificationRecipient,
    query: Record<string, unknown>,
  ): Promise<PaginatedResponseDto<NotificationResponseDto> | null> {
    const cacheKey = await this.buildUserNotificationsKey(recipient, query);
    const cached =
      await this.cacheService.get<
        PaginatedResponseDto<NotificationResponseDto>
      >(cacheKey);

    if (cached) {
      this.logger.debug('Cache HIT for user notifications', {
        userId: recipient.userId,
      });
      return cached;
    }

    this.logger.debug('Cache MISS for user notifications', {
      userId: recipient.userId,
    });
    return null;
  }

  async setUserNotifications(
    recipient: NotificationRecipient,
    query: Record<string, unknown>,
    value: PaginatedResponseDto<NotificationResponseDto>,
    ttl: number = 300,
  ): Promise<void> {
    const cacheKey = await this.buildUserNotificationsKey(recipient, query);
    await this.cacheService.set(cacheKey, value, ttl);
    this.logger.debug('Cache SET for user notifications', {
      userId: recipient.userId,
      ttl,
    });
  }

  async getUnreadCount(
    recipient: NotificationRecipient,
  ): Promise<number | null> {
    const cacheKey = await this.buildUnreadCountKey(recipient);
    const cached = await this.cacheService.get<number>(cacheKey);

    if (cached !== null) {
      this.logger.debug('Cache HIT for unread count', {
        userId: recipient.userId,
      });
      return cached;
    }

    this.logger.debug('Cache MISS for unread count', {
      userId: recipient.userId,
    });
    return null;
  }

  async setUnreadCount(
    recipient: NotificationRecipient,
    count: number,
    ttl: number = 60,
  ): Promise<void> {
    const cacheKey = await this.buildUnreadCountKey(recipient);
    await this.cacheService.set(cacheKey, count, ttl);
    this.logger.debug('Cache SET for unread count', {
      userId: recipient.userId,
      ttl,
    });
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
