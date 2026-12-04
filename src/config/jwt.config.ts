import { registerAs } from '@nestjs/config';
import { ConfigService } from '@nestjs/config';

export interface JwtConfig {
  secret: string;
  accessExpiresIn: string;
  refreshExpiresIn: string;
}

const requireSecret = (secret: string | undefined): string => {
  if (!secret) {
    throw new Error('JWT_SECRET must be set');
  }
  return secret;
};

export const jwtConfig = (configService: ConfigService): JwtConfig => ({
  secret: requireSecret(configService.get<string>('JWT_SECRET')),
  accessExpiresIn: configService.get<string>('JWT_ACCESS_EXPIRE', '15m'),
  refreshExpiresIn: configService.get<string>('JWT_REFRESH_EXPIRE', '30d'),
});

export default registerAs('jwt', (): JwtConfig => ({
  secret: requireSecret(process.env.JWT_SECRET),
  accessExpiresIn: process.env.JWT_ACCESS_EXPIRE || '15m',
  refreshExpiresIn: process.env.JWT_REFRESH_EXPIRE || '30d',
}));
