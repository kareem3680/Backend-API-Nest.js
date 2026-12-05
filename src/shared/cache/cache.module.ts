import { Module, Global } from '@nestjs/common';
import { CacheModule as NestCacheModule } from '@nestjs/cache-manager';
import { ConfigService } from '@nestjs/config';
import { createKeyv } from '@keyv/redis';
import { CacheService } from './cache.service.js';
import { RedisThrottlerStorage } from './redis-throttler.storage.js';
import { redisConfig } from '../../config/redis.config.js';
import { LoggerService } from '../../common/utils/logger.util.js';

const MAX_RECONNECT_DELAY_MS = 5000;
// How long a cache call waits for Redis to (re)connect before it falls back to the database.
const CONNECT_WAIT_MS = 250;
// How long a sent command waits for its reply, so a Redis that stops answering without
// closing the connection (a network partition) also falls back to the database.
const COMMAND_TIMEOUT_MS = 500;

@Global()
@Module({
  imports: [
    NestCacheModule.registerAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const config = redisConfig(configService);
        const logger = new LoggerService(CacheService.name);
        // While Redis is down, commands do not queue and a call waits at most CONNECT_WAIT_MS,
        // so CacheService falls back to the database.
        const redis = createKeyv(
          {
            url: config.url,
            disableOfflineQueue: true,
            commandOptions: {
              timeout: COMMAND_TIMEOUT_MS,
              rejectInFlight: true,
            },
            socket: {
              connectTimeout: Number(config.connectTimeout),
              reconnectStrategy: (retries: number) =>
                Math.min(retries * 200, MAX_RECONNECT_DELAY_MS),
            },
          },
          { throwOnErrors: true, connectionTimeout: CONNECT_WAIT_MS },
        );
        // Without a listener, a dropped connection's error event crashes the process.
        redis.on('error', (error: Error) =>
          logger.warn('Redis unavailable', { error: error.message }),
        );
        return { stores: [redis] };
      },
    }),
  ],
  providers: [CacheService, RedisThrottlerStorage],
  exports: [CacheService, RedisThrottlerStorage],
})
export class CacheModule {}
