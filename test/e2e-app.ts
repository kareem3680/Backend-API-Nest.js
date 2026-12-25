import { Test } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DataSource } from 'typeorm';
import { PasswordHasher } from '@nestjs/authentication';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import { AuthService } from '../src/modules/identity/auth/auth.service.js';
import { CacheService } from '../src/shared/cache/cache.service.js';
import { User } from '../src/modules/identity/entities/user.entity.js';
import { Company } from '../src/modules/identity/entities/company.entity.js';
import { UserFcmToken } from '../src/modules/identity/entities/user-fcm-token.entity.js';
import { Notification } from '../src/modules/notifications/entities/notification.entity.js';
import {
  NotificationsRepository,
  type NotificationTargets,
} from '../src/modules/notifications/repository/notifications.repository.js';
import type { UserRole } from '../src/common/constants/index.js';
import { postgresConnectionOptions } from '../src/config/database.config.js';

export interface E2eContext {
  app: NestExpressApplication;
  dataSource: DataSource;
  mailbox: InMemoryMailTransport;
  url: string;
}

// `env` overrides variables while the app is built, e.g. a REDIS_URL nothing listens on.
export async function createE2eApp(
  env: Record<string, string> = {},
): Promise<E2eContext> {
  const saved = { ...process.env };
  Object.assign(process.env, env);
  const mailbox = new InMemoryMailTransport();
  let app: NestExpressApplication;
  try {
    if (!outboxPurged) {
      await purgeUndeliveredOutbox();
      outboxPurged = true;
    }
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailTransport)
      .useValue(mailbox)
      .overrideProvider(PasswordHasher)
      .useValue(new PasswordHasher({ logN: 10 }))
      .compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.listen(0, '127.0.0.1');
  } finally {
    process.env = saved;
  }
  if (!env.REDIS_URL) {
    await resetRateLimits(app.get(CacheService));
  }

  return {
    app,
    dataSource: app.get(DataSource),
    mailbox,
    url: await app.getUrl(),
  };
}

// Vitest loads this module once per test file. Messages an earlier file left undelivered would
// otherwise reach this file's mailbox, so its first app starts with an empty outbox.
let outboxPurged = false;

async function purgeUndeliveredOutbox(): Promise<void> {
  const db = new DataSource({
    ...postgresConnectionOptions((key) => process.env[key]),
    entities: [],
    migrationsRun: false,
  });
  await db.initialize();
  try {
    const [{ exists }] = (await db.query(
      `SELECT to_regclass('nest_outbox.messages') IS NOT NULL AS exists`,
    )) as { exists: boolean }[];
    if (exists) {
      await db.query(`DELETE FROM nest_outbox.messages`);
    }
  } finally {
    await db.destroy();
  }
}

// Rate-limit counters live in the shared Redis: each app starts with none, as one instance would.
export async function resetRateLimits(cache: CacheService): Promise<void> {
  await cache.evalOrFail(
    "for _, key in ipairs(redis.call('KEYS', ARGV[1])) do redis.call('DEL', key) end",
    [],
    ['dev:throttle:*'],
  );
}

const runId = `${Date.now()}${Math.floor(Math.random() * 1000)}`;

export async function createCompany(
  ctx: E2eContext,
  label: string,
): Promise<Company> {
  const repo = ctx.dataSource.getRepository(Company);
  return repo.save(
    repo.create({
      name: `${label}-${runId}`,
      nameAr: label,
      nameEn: label,
      email: `${label}-${runId}@company.test`,
      phone: '000',
      whatsapp: '000',
      commercialRegisterNumber: `CR-${label}-${runId}`,
      country: 'EG',
      politicalManager: 'Manager',
      taxNumber: `TAX-${label}-${runId}`,
      legalEntityName: label,
      city: 'Cairo',
    }),
  );
}

export async function createUser(
  ctx: E2eContext,
  label: string,
  role: UserRole,
  companyId: string | null,
): Promise<User> {
  const repo = ctx.dataSource.getRepository(User);
  return repo.save(
    repo.create({
      name: label,
      email: `${label}-${runId}@user.test`,
      password: await ctx.app.get(PasswordHasher).hash('Passw0rd'),
      role,
      companyId,
      active: true,
    }),
  );
}

// Only one super admin may exist, so the suites share it.
export async function superAdminFor(ctx: E2eContext): Promise<User> {
  const existing = await ctx.dataSource
    .getRepository(User)
    .findOneBy({ role: 'super-admin' });
  return existing ?? createUser(ctx, 'root', 'super-admin', null);
}

export async function createNotification(
  ctx: E2eContext,
  data: Partial<Notification>,
  targets: Partial<NotificationTargets>,
): Promise<Notification> {
  return ctx.app
    .get(NotificationsRepository)
    .createWithTargets(
      { title: 'Notification', message: 'Hello', ...data },
      { toUser: [], toRole: [], ...targets },
    );
}

export async function fcmTokensOf(
  ctx: E2eContext,
  userId: string,
): Promise<string[]> {
  const rows = await ctx.dataSource
    .getRepository(UserFcmToken)
    .find({ where: { userId }, order: { token: 'ASC' } });
  return rows.map((row) => row.token);
}

export async function tokensFor(
  ctx: E2eContext,
  user: User,
): Promise<{ accessToken: string; refreshToken: string }> {
  // Signed for the stored row, as the app does: tokens carry the current password version.
  const current = await ctx.dataSource
    .getRepository(User)
    .findOneByOrFail({ id: user.id });
  return ctx.app.get(AuthService).issueTokens(current);
}

export const waitFor = async <T>(
  check: () => Promise<T | undefined>,
  timeoutMs = 10_000,
): Promise<T> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error('Timed out waiting');
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};
