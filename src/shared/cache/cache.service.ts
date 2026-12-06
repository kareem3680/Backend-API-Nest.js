import {
  Injectable,
  Inject,
  OnModuleInit,
  BeforeApplicationShutdown,
} from '@nestjs/common';
import { setTimeout as delay } from 'node:timers/promises';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { ConfigService } from '@nestjs/config';
import type { Cache } from 'cache-manager';
import type KeyvRedis from '@keyv/redis';
import { redisConfig } from '../../config/redis.config.js';
import { LoggerService } from '../../common/utils/logger.util.js';

const INCREMENT_WITH_TTL = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return count`;
// A graceful close waits for replies to commands already sent; on a stalled connection they
// never come, so the client is destroyed after this.
const CLOSE_WAIT_MS = 1000;

@Injectable()
export class CacheService implements OnModuleInit, BeforeApplicationShutdown {
  private readonly logger = new LoggerService(CacheService.name);
  private readonly envPrefix: string;
  private readonly defaultTtl: number;
  private readonly connectTimeout: number;
  private shuttingDown = false;

  constructor(
    @Inject(CACHE_MANAGER) private cacheManager: Cache,
    private configService: ConfigService,
  ) {
    this.envPrefix = process.env.NODE_ENV === 'production' ? 'prod' : 'dev';
    const config = redisConfig(this.configService);
    this.defaultTtl = config.defaultTtl;
    this.connectTimeout = Number(config.connectTimeout);
  }

  // Waits up to connectTimeout so the first requests find Redis connected; past that,
  // node-redis keeps connecting in the background.
  async onModuleInit(): Promise<void> {
    const connected = await Promise.race([
      this.connect(),
      delay(this.connectTimeout, undefined, { ref: false }),
    ]);
    if (connected === undefined) {
      this.logger.warn('Redis unavailable at startup', {
        error: `not connected after ${this.connectTimeout} ms`,
      });
    }
  }

  // Runs after the workers drained in onModuleDestroy; the cache store's own disconnect,
  // later, finds the client closed.
  async beforeApplicationShutdown(): Promise<void> {
    this.shuttingDown = true;
    const client = this.client;
    if (!client.isOpen) return;
    const closed = await Promise.race([
      client.close().then(() => true),
      delay(CLOSE_WAIT_MS, false, { ref: false }),
    ]);
    if (!closed) void client.destroy();
  }

  private buildKey(key: string, namespace?: string): string {
    const nsPart = namespace ? `${namespace}:` : '';
    return `${this.envPrefix}:${nsPart}${key}`;
  }

  private get redisStore() {
    return this.cacheManager.stores[0];
  }

  private get client() {
    return (this.redisStore.store as KeyvRedis<unknown>).client;
  }

  private connect(): Promise<boolean> {
    return this.client.connect().then(
      () => true,
      (error: Error) => {
        if (!this.shuttingDown) {
          this.logger.warn('Redis connect failed', { error: error.message });
        }
        return false;
      },
    );
  }

  // Never waits for a handshake: while the client is not ready, a call fails at once. A
  // client that is no longer open (closed after a failed call) is reconnected in the background.
  private redisClient() {
    const client = this.client;
    if (!client.isReady) {
      if (!client.isOpen && !this.shuttingDown) void this.connect();
      throw new Error('Redis is not connected');
    }
    return client;
  }

  // cache-manager and Keyv turn Redis failures into misses, so Redis itself is asked.
  async ping(): Promise<void> {
    await this.redisClient().ping();
  }

  // Counters live outside Keyv (plain Redis integers), so they are only read through these methods.
  // Throws while Redis is unavailable, for limits a security check depends on; the first
  // increment starts the TTL.
  async incrementOrFail(
    key: string,
    ttl: number,
    namespace?: string,
  ): Promise<number> {
    const count = await this.evalOrFail(
      INCREMENT_WITH_TTL,
      [key],
      [String(ttl)],
      namespace,
    );
    return Number(count);
  }

  /** Runs a Lua script on namespaced keys; throws while Redis is unavailable. */
  async evalOrFail(
    script: string,
    keys: string[],
    args: string[],
    namespace?: string,
  ): Promise<unknown> {
    return this.redisClient().eval(script, {
      keys: keys.map((key) => this.buildKey(key, namespace)),
      arguments: args,
    });
  }

  async deleteCounter(key: string, namespace?: string): Promise<void> {
    try {
      await this.redisClient().del(this.buildKey(key, namespace));
    } catch (error) {
      this.logger.error(`Cache counter delete error: ${key}`, {
        stack: (error as Error).stack,
      });
    }
  }

  private async read<T>(fullKey: string): Promise<T | null> {
    this.redisClient();
    const value = await this.cacheManager.get<T>(fullKey);
    if (value !== null && value !== undefined) {
      this.logger.debug(`Cache HIT: ${fullKey}`);
      return value;
    }
    this.logger.debug(`Cache MISS: ${fullKey}`);
    return null;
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
      this.redisClient();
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
      this.redisClient();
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
