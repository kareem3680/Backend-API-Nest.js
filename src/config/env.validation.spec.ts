import 'reflect-metadata';
import { validateEnv } from './env.validation.js';

const SECRET = 'a-jwt-secret-that-is-longer-than-32-bytes';

const messageFor = (values: Record<string, string>): string => {
  try {
    validateEnv({ JWT_SECRET: SECRET, ...values });
  } catch (error) {
    return (error as Error).message;
  }
  return '';
};

describe('validateEnv', () => {
  it('serves the variables unchanged, as strings', () => {
    const env = {
      JWT_SECRET: SECRET,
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

  it('needs only a JWT secret of at least 32 characters', () => {
    expect(() => validateEnv({ JWT_SECRET: SECRET })).not.toThrow();
    expect(messageFor({ JWT_SECRET: '' })).toContain('JWT_SECRET');
    expect(messageFor({ JWT_SECRET: 'too-short' })).toContain('JWT_SECRET');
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
      DATABASE_URL: 'mysql://admin:hunter22@db/app',
      PORT: 'abc',
    });

    expect(message).toContain('JWT_SECRET');
    expect(message).toContain('DATABASE_URL');
    expect(message).toContain('PORT');
    expect(message).not.toContain('short-secret-value');
    expect(message).not.toContain('hunter22');
  });
});
