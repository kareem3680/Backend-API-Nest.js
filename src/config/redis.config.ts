import { ConfigService } from '@nestjs/config';

export interface RedisConfig {
  url: string;
  connectTimeout: number;
  defaultTtl: number;
}

export const redisConfig = (configService: ConfigService): RedisConfig => ({
  url: configService.get<string>('REDIS_URL', 'redis://localhost:6379'),
  connectTimeout: configService.get<number>('REDIS_CONNECT_TIMEOUT', 5000),
  defaultTtl: configService.get<number>('CACHE_TTL', 3600),
});
