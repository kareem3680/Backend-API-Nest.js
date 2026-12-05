import { registerAs } from '@nestjs/config';
import { ConfigService } from '@nestjs/config';

export interface AppConfig {
  nodeEnv: string;
  port: number;
  allowedOrigins: string;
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

export const appConfig = (configService: ConfigService): AppConfig => ({
  nodeEnv: configService.get<string>('NODE_ENV', 'development'),
  port: configService.get<number>('PORT', 8000),
  allowedOrigins: configService.get<string>('ALLOWED_ORIGINS', '*'),
  throttleTtl: configService.get<number>('THROTTLE_TTL', 60000),
  throttleLimit: configService.get<number>('THROTTLE_LIMIT', 100),
  trustProxy: parseTrustProxy(configService.get<string>('TRUST_PROXY')),
});

export default registerAs('app', (): AppConfig => ({
  nodeEnv: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT || '8000', 10),
  allowedOrigins: process.env.ALLOWED_ORIGINS || '*',
  throttleTtl: parseInt(process.env.THROTTLE_TTL || '60000', 10),
  throttleLimit: parseInt(process.env.THROTTLE_LIMIT || '100', 10),
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
}));
