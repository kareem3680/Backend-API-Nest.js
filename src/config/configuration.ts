import { ConfigService } from '@nestjs/config';

export interface AppConfig {
  nodeEnv: string;
  port: number;
  allowedOrigins: string[];
  throttleTtl: number;
  throttleLimit: number;
  trustProxy: number | string | false;
}

// Express `trust proxy`: the number of proxies in front of the app, or their addresses.
// `true` would take the client address from any X-Forwarded-For a client sends.
export const parseTrustProxy = (
  value: string | undefined,
): number | string | false => {
  const setting = (value ?? '1').trim();
  if (setting === 'true') {
    throw new Error(
      'TRUST_PROXY=true trusts a client-sent X-Forwarded-For: set the number of proxies or their addresses',
    );
  }
  if (setting === 'false') {
    return false;
  }
  return /^\d+$/.test(setting) ? Number(setting) : setting;
};

const LOCAL_ORIGINS = [
  'http://localhost:3000',
  'http://localhost:4200',
  'http://localhost:5173',
];

// Browser origins allowed by HTTP CORS and Socket.io, both with credentials. Only an explicit
// development or test environment falls back to localhost, so a server never does by omission.
export const parseAllowedOrigins = (
  value: string | undefined,
  nodeEnv: string | undefined,
): string[] => {
  if (!value?.trim()) {
    if (nodeEnv === 'development' || nodeEnv === 'test') {
      return LOCAL_ORIGINS;
    }
    throw new Error(
      `ALLOWED_ORIGINS must be set when NODE_ENV is ${nodeEnv ?? 'unset'}: the browser origins allowed to call the API, separated by commas`,
    );
  }
  const origins = value.split(',').map((origin) => origin.trim());
  if (origins.includes('*')) {
    throw new Error(
      'ALLOWED_ORIGINS cannot contain "*": credentials are allowed, so list each origin',
    );
  }
  if (origins.includes('')) {
    throw new Error('ALLOWED_ORIGINS has an empty entry');
  }
  return origins;
};

export const appConfig = (configService: ConfigService): AppConfig => ({
  nodeEnv: configService.get<string>('NODE_ENV', 'development'),
  port: configService.get<number>('PORT', 8000),
  allowedOrigins: parseAllowedOrigins(
    configService.get<string>('ALLOWED_ORIGINS'),
    configService.get<string>('NODE_ENV'),
  ),
  throttleTtl: configService.get<number>('THROTTLE_TTL', 60000),
  throttleLimit: configService.get<number>('THROTTLE_LIMIT', 100),
  trustProxy: parseTrustProxy(configService.get<string>('TRUST_PROXY')),
});
