import { ConfigService } from '@nestjs/config';

export interface SocketConfig {
  rateLimitWindowMs: number;
  rateLimitMaxCount: number;
  rateLimiterCleanupMs: number;
  rateLimiterTtlMs: number;
}

export const socketConfig = (configService: ConfigService): SocketConfig => ({
  rateLimitWindowMs: configService.get<number>(
    'SOCKET_RATE_LIMIT_WINDOW_MS',
    60000,
  ),
  rateLimitMaxCount: configService.get<number>(
    'SOCKET_RATE_LIMIT_MAX_COUNT',
    20,
  ),
  rateLimiterCleanupMs: configService.get<number>(
    'SOCKET_RATE_LIMITER_CLEANUP_MS',
    300000,
  ),
  rateLimiterTtlMs: configService.get<number>(
    'SOCKET_RATE_LIMITER_TTL_MS',
    600000,
  ),
});
