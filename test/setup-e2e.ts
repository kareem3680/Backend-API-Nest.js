import { tmpdir } from 'os';
import { join } from 'path';

Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL:
    process.env.E2E_DATABASE_URL ?? 'postgres://e2e:e2e@127.0.0.1:55432/e2e',
  DB_MIGRATIONS_RUN: 'true',
  REDIS_URL: process.env.E2E_REDIS_URL ?? 'redis://127.0.0.1:56379',
  JWT_SECRET: 'e2e-secret-that-is-longer-than-thirty-two-bytes',
  JWT_ACCESS_EXPIRE: '15m',
  JWT_REFRESH_EXPIRE: '30d',
  ALLOWED_ORIGINS: 'http://localhost',
  BREVO_API_KEY: '',
  FIREBASE_PROJECT_ID: '',
  FIREBASE_CLIENT_EMAIL: '',
  FIREBASE_PRIVATE_KEY: '',
  LOG_PATH: join(tmpdir(), 'api-postgre-sql-e2e-logs'),
  LOG_LEVEL: 'error',
});

delete process.env.OBSERVE_APP_KEY;
delete process.env.OBSERVE_APP_SECRET;
