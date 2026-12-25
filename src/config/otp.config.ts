import { ConfigService } from '@nestjs/config';
import { refusePublishedSecret } from './published-secrets.js';

export const OTP_HMAC_SECRET_MIN_BYTES = 32;

/**
 * The key one-time codes are hashed with. Required everywhere, test included, with no
 * fallback; it must not be the JWT secret. Messages name the variable, never its value.
 */
export const otpHmacSecret = (configService: ConfigService): string => {
  const secret = configService.get<string>('OTP_HMAC_SECRET');
  if (!secret) {
    throw new Error('OTP_HMAC_SECRET must be set');
  }
  if (Buffer.byteLength(secret, 'utf8') < OTP_HMAC_SECRET_MIN_BYTES) {
    throw new Error(
      `OTP_HMAC_SECRET must be at least ${OTP_HMAC_SECRET_MIN_BYTES} bytes`,
    );
  }
  refusePublishedSecret('OTP_HMAC_SECRET', secret);
  if (secret === configService.get<string>('JWT_SECRET')) {
    throw new Error('OTP_HMAC_SECRET must differ from JWT_SECRET');
  }
  return secret;
};
