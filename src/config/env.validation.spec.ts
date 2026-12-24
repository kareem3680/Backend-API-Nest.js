import 'reflect-metadata';
import { validateEnv } from './env.validation.js';

const SECRET = 'a-jwt-secret-that-is-longer-than-32-bytes';
const OTP_SECRET = 'an-otp-key-that-is-longer-than-32-bytes';
const SECRETS = { JWT_SECRET: SECRET, OTP_HMAC_SECRET: OTP_SECRET };

const messageFor = (values: Record<string, string>): string => {
  try {
    validateEnv({ ...SECRETS, ...values });
  } catch (error) {
    return (error as Error).message;
  }
  return '';
};

describe('validateEnv', () => {
  it('serves the variables unchanged, as strings', () => {
    const env = {
      ...SECRETS,
      NODE_ENV: 'production',
      PORT: '8000',
      DB_SSL: 'true',
      DATABASE_URL: 'postgres://user:pass@db:5432/app',
      REDIS_URL: 'rediss://cache:6380',
      SMTP_URL: '',
      LOG_LEVEL: 'debug',
      PATH: '/usr/bin',
    };

    expect(validateEnv(env)).toBe(env);
    expect(validateEnv(env)).toEqual(env);
  });

  it('needs only the JWT secret, of at least 32 characters, and the OTP secret, of at least 32 bytes', () => {
    expect(() => validateEnv(SECRETS)).not.toThrow();
    expect(messageFor({ JWT_SECRET: '' })).toContain('JWT_SECRET');
    expect(messageFor({ JWT_SECRET: 'too-short' })).toContain('JWT_SECRET');
    expect(() => validateEnv({ JWT_SECRET: SECRET })).toThrow(
      /OTP_HMAC_SECRET/,
    );
    expect(messageFor({ OTP_HMAC_SECRET: 'too-short' })).toContain(
      'OTP_HMAC_SECRET',
    );
    expect(messageFor({ OTP_HMAC_SECRET: 'x'.repeat(31) })).toContain(
      'OTP_HMAC_SECRET',
    );
    expect(() =>
      validateEnv({ ...SECRETS, OTP_HMAC_SECRET: 'x'.repeat(32) }),
    ).not.toThrow();
    // 16 two-byte characters: 32 bytes, so accepted although shorter than 32 characters.
    expect(() =>
      validateEnv({ ...SECRETS, OTP_HMAC_SECRET: 'é'.repeat(16) }),
    ).not.toThrow();
  });

  it.each([
    ['NODE_ENV', 'prodution'],
    ['PORT', '80OO'],
    ['PORT', '70000'],
    ['THROTTLE_LIMIT', '0'],
    ['THROTTLE_TTL', ''],
    ['CACHE_TTL', '1.5'],
    ['DB_SSL', 'TRUE'],
    ['DB_SSL', ''],
    ['DB_MIGRATIONS_RUN', 'yes'],
    ['DATABASE_URL', 'mysql://db/app'],
    ['REDIS_URL', 'localhost:6379'],
    ['SMTP_URL', 'mail.example.com'],
    ['LOG_LEVEL', 'trace'],
    ['SOCKET_RATE_LIMIT_MAX_COUNT', 'twenty'],
  ])('refuses %s=%s', (key, value) => {
    expect(messageFor({ [key]: value })).toContain(key);
  });

  it('reports every invalid variable without quoting any value', () => {
    const message = messageFor({
      JWT_SECRET: 'short-secret-value',
      OTP_HMAC_SECRET: 'short-otp-value',
      DATABASE_URL: 'mysql://admin:hunter22@db/app',
      PORT: 'abc',
    });

    expect(message).toContain('JWT_SECRET');
    expect(message).toContain('OTP_HMAC_SECRET');
    expect(message).toContain('DATABASE_URL');
    expect(message).toContain('PORT');
    expect(message).not.toContain('short-secret-value');
    expect(message).not.toContain('short-otp-value');
    expect(message).not.toContain('hunter22');
  });
});
