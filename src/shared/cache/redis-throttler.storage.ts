import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import {
  ThrottlerStorageService,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import { CacheService } from './cache.service.js';
import { LoggerService } from '../../common/utils/logger.util.js';

const NAMESPACE = 'throttle';

// A fixed window per key and throttler. Past the limit the key is blocked for blockDuration,
// and its window starts again afterwards. Returns hits, window ms, blocked (0/1), block ms.
const INCREMENT = `
local blockMs = redis.call('PTTL', KEYS[2])
if blockMs > 0 then
  return {tonumber(redis.call('GET', KEYS[1]) or '0'), math.max(redis.call('PTTL', KEYS[1]), 0), 1, blockMs}
end
local hits = redis.call('INCR', KEYS[1])
if hits == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
local windowMs = redis.call('PTTL', KEYS[1])
if hits > tonumber(ARGV[2]) then
  redis.call('SET', KEYS[2], '1', 'PX', ARGV[3])
  redis.call('DEL', KEYS[1])
  return {hits, math.max(windowMs, 0), 1, tonumber(ARGV[3])}
end
return {hits, math.max(windowMs, 0), 0, 0}`;

type ThrottlerStorageRecord = Awaited<
  ReturnType<ThrottlerStorage['increment']>
>;

const seconds = (ms: number) => Math.ceil(ms / 1000);

/**
 * Throttler counters shared by every instance. While Redis is unavailable each instance
 * counts in its own memory, so limits still hold per instance.
 */
@Injectable()
export class RedisThrottlerStorage
  implements ThrottlerStorage, OnApplicationShutdown
{
  private readonly logger = new LoggerService(RedisThrottlerStorage.name);
  private readonly fallback = new ThrottlerStorageService();
  private degraded = false;

  constructor(private readonly cacheService: CacheService) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    // One hash tag, so both keys live in the same slot on a Redis Cluster.
    const tagged = `{${throttlerName}:${key}}`;
    try {
      const [hits, windowMs, blocked, blockMs] =
        (await this.cacheService.evalOrFail(
          INCREMENT,
          [`${tagged}:hits`, `${tagged}:block`],
          [String(ttl), String(limit), String(blockDuration)],
          NAMESPACE,
        )) as number[];
      this.recovered();
      return {
        totalHits: hits,
        timeToExpire: seconds(windowMs),
        isBlocked: blocked === 1,
        timeToBlockExpire: seconds(blockMs),
      };
    } catch (error) {
      if (!this.degraded) {
        this.degraded = true;
        this.logger.warn('Rate limits counted in memory: Redis unavailable', {
          error: (error as Error).message,
        });
      }
      return this.fallback.increment(
        key,
        ttl,
        limit,
        blockDuration,
        throttlerName,
      );
    }
  }

  /** Forgets the key's hits and its block; without Redis, those counted in this instance. */
  async reset(key: string, throttlerName: string): Promise<void> {
    if (this.fallback.storage.has(key)) {
      this.fallback['resetBlockedRequest'](key, throttlerName);
    }
    const tagged = `{${throttlerName}:${key}}`;
    await this.cacheService
      .evalOrFail(
        "return redis.call('DEL', KEYS[1], KEYS[2])",
        [`${tagged}:hits`, `${tagged}:block`],
        [],
        NAMESPACE,
      )
      .catch((error: Error) =>
        this.logger.warn('Rate limit not cleared: Redis unavailable', {
          error: error.message,
        }),
      );
  }

  onApplicationShutdown(): void {
    this.fallback.onApplicationShutdown();
  }

  private recovered(): void {
    if (this.degraded) {
      this.degraded = false;
      this.logger.info('Rate limits counted in Redis again');
    }
  }
}
