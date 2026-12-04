import { Injectable, Inject } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { ConfigService } from '@nestjs/config';
import type { Cache } from 'cache-manager';
import type KeyvRedis from '@keyv/redis';
import { redisConfig } from '../../config/redis.config.js';
import { LoggerService } from '../../common/utils/logger.util.js';

@Injectable()
export class CacheService {
  private readonly logger = new LoggerService(CacheService.name);
  private readonly envPrefix: string;
  private readonly defaultTtl: number;

  constructor(
    @Inject(CACHE_MANAGER) private cacheManager: Cache,
    private configService: ConfigService,
  ) {
    this.envPrefix = process.env.NODE_ENV === 'production' ? 'prod' : 'dev';
    const config = redisConfig(this.configService);
    this.defaultTtl = config.defaultTtl;
  }

  private buildKey(key: string, namespace?: string): string {
    const nsPart = namespace ? `${namespace}:` : '';
    return `${this.envPrefix}:${nsPart}${key}`;
  }

  private get redisStore() {
    return this.cacheManager.stores[0];
  }

  // cache-manager and Keyv turn Redis failures into misses, so Redis itself is asked.
  async ping(): Promise<void> {
    const client = await (
      this.redisStore.store as KeyvRedis<unknown>
    ).getClient();
    await client.ping();
  }

  private async read<T>(fullKey: string): Promise<T | null> {
    const value = await this.cacheManager.get<T>(fullKey);
    if (value !== null && value !== undefined) {
      this.logger.debug(`Cache HIT: ${fullKey}`);
      return value;
    }
    this.logger.debug(`Cache MISS: ${fullKey}`);
    return null;
  }

  // For values a security check depends on: while Redis is unavailable these throw instead of
  // reading a miss or dropping the write.
  async getOrFail<T>(key: string, namespace?: string): Promise<T | null> {
    await this.ping();
    return this.read<T>(this.buildKey(key, namespace));
  }

  async setOrFail(
    key: string,
    value: unknown,
    ttl: number,
    namespace?: string,
  ): Promise<void> {
    await this.ping();
    const written = await this.redisStore.set(
      this.buildKey(key, namespace),
      value,
      ttl * 1000,
    );
    if (!written) {
      throw new Error('Cache write failed');
    }
  }

  async get<T>(key: string, namespace?: string): Promise<T | null> {
    try {
      return await this.read<T>(this.buildKey(key, namespace));
    } catch (error) {
      this.logger.error(`Cache get error: ${key}`, {
        stack: (error as Error).stack,
      });
      return null;
    }
  }

  async set(
    key: string,
    value: unknown,
    ttl?: number,
    namespace?: string,
  ): Promise<boolean> {
    try {
      const fullKey = this.buildKey(key, namespace);
      const ttlToUse = (ttl ?? this.defaultTtl) * 1000;
      await this.cacheManager.set(fullKey, value, ttlToUse);
      this.logger.debug(`Cache SET: ${fullKey} (TTL: ${ttlToUse}ms)`);
      return true;
    } catch (error) {
      this.logger.error(`Cache set error: ${key}`, {
        stack: (error as Error).stack,
      });
      return false;
    }
  }

  async del(key: string, namespace?: string): Promise<boolean> {
    try {
      const fullKey = this.buildKey(key, namespace);
      await this.cacheManager.del(fullKey);
      this.logger.debug(`Cache DELETED: ${fullKey}`);
      return true;
    } catch (error) {
      this.logger.error(`Cache delete error: ${key}`, {
        stack: (error as Error).stack,
      });
      return false;
    }
  }

  async wrap<T>(
    key: string,
    fetchFn: () => Promise<T>,
    ttl?: number,
    namespace?: string,
  ): Promise<T> {
    const cached = await this.get<T>(key, namespace);
    if (cached !== null) {
      return cached;
    }

    const fresh = await fetchFn();
    if (fresh !== null && fresh !== undefined) {
      await this.set(key, fresh, ttl, namespace);
    }
    return fresh;
  }
}
