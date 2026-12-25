import { ConfigService } from '@nestjs/config';
import type { Duration } from '@nestjs/authentication';
import { refusePublishedSecret } from './published-secrets.js';

export interface JwtConfig {
  secret: string;
  accessExpiresIn: Duration;
  refreshExpiresIn: Duration;
}

const DURATION_PATTERN = /^\d+(?:\.\d+)?(?:ms|s|m|h|d|w)$/;

const requireSecret = (secret: string | undefined): string => {
  if (!secret) {
    throw new Error('JWT_SECRET must be set');
  }
  refusePublishedSecret('JWT_SECRET', secret);
  return secret;
};

const toDuration = (name: string, value: string): Duration => {
  if (!DURATION_PATTERN.test(value)) {
    throw new Error(`${name} must be a duration such as "15m" or "30d"`);
  }
  return value as Duration;
};

export const jwtConfig = (configService: ConfigService): JwtConfig => ({
  secret: requireSecret(configService.get<string>('JWT_SECRET')),
  accessExpiresIn: toDuration(
    'JWT_ACCESS_EXPIRE',
    configService.get<string>('JWT_ACCESS_EXPIRE', '15m'),
  ),
  refreshExpiresIn: toDuration(
    'JWT_REFRESH_EXPIRE',
    configService.get<string>('JWT_REFRESH_EXPIRE', '30d'),
  ),
});
