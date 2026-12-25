import { randomUUID } from 'crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { PasswordHasher } from '@nestjs/authentication';
import { createE2eApp } from './e2e-app.js';
import { postgresConnectionOptions } from '../src/config/database.config.js';
import { MIGRATIONS } from '../src/database/migrations/index.js';

const BEFORE_EMAILS = MIGRATIONS.findIndex(
  (migration) => migration.name === 'NormalizeUserEmails1798128114729',
);
const THROUGH_EMAILS = BEFORE_EMAILS + 1;

// Stored emails are lowercased and made unique on lower(email). Accounts that would collide
// stop the migration with nothing changed. It runs on a database of its own.
describe('Email normalization migration (e2e)', () => {
  const database = `migrate_emails_${Date.now()}`;
  const url = Object.assign(new URL(process.env.DATABASE_URL!), {
    pathname: `/${database}`,
  }).toString();
  let db: DataSource;

  const connect = (migrations: typeof MIGRATIONS) =>
    new DataSource({
      ...postgresConnectionOptions((key) =>
        key === 'DATABASE_URL' ? url : process.env[key],
      ),
      entities: [],
      migrations,
      migrationsRun: false,
    }).initialize();

  const admin = async (sql: string) => {
    const shared = new DataSource({
      ...postgresConnectionOptions((key) => process.env[key]),
      entities: [],
      migrationsRun: false,
    });
    await shared.initialize();
    try {
      await shared.query(sql);
    } finally {
      await shared.destroy();
    }
  };

  const rows = <T>(sql: string, parameters: unknown[] = []) =>
    db.query(sql, parameters) as Promise<T[]>;
  const emails = () =>
    rows<{ id: string; email: string }>(
      `SELECT id, email FROM users ORDER BY email`,
    );
  const indexExists = async () =>
    (
      await rows(
        `SELECT 1 FROM pg_indexes WHERE indexname = 'users_email_lower_idx'`,
      )
    ).length > 0;
  const lastMigration = async () =>
    (
      await rows<{ name: string }>(
        `SELECT name FROM migrations ORDER BY id DESC LIMIT 1`,
      )
    )[0].name;

  const ids = {
    clean: randomUUID(),
    mixed: randomUUID(),
    spaced: randomUUID(),
    firstDup: randomUUID(),
    secondDup: randomUUID(),
  };

  beforeAll(async () => {
    await admin(`CREATE DATABASE ${database}`);
    db = await connect(MIGRATIONS.slice(0, BEFORE_EMAILS));
    await db.runMigrations();

    const user = (id: string, email: string, createdAt: string) =>
      db.query(
        `INSERT INTO users (id, name, email, password, role, created_at) VALUES ($1, 'U', $2, '$scrypt$x', 'admin', $3::timestamptz)`,
        [id, email, createdAt],
      );
    await user(ids.clean, 'clean@user.test', '2026-01-01');
    await user(ids.mixed, 'Mixed.Case@User.TEST', '2026-01-02');
    await user(ids.spaced, '  spaced@user.test ', '2026-01-03');
    await user(ids.firstDup, 'Dup@User.test', '2026-01-04');
    await user(ids.secondDup, ' dup@user.test', '2026-01-05');
    await db.query(`UPDATE users SET password = $1 WHERE id = $2`, [
      await new PasswordHasher({ logN: 10 }).hash('Passw0rd'),
      ids.mixed,
    ]);
    await db.query(
      `INSERT INTO verification_codes (user_id, purpose, code_hash, expires_at, new_email) VALUES ($1, 'email-change', 'h', now(), ' New.Address@User.TEST')`,
      [ids.clean],
    );
    await db.destroy();
    db = await connect(MIGRATIONS.slice(0, THROUGH_EMAILS));
  });

  afterAll(async () => {
    await db?.destroy();
    await admin(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
  });

  it('stops on accounts that collide once case and spaces are ignored, naming ids and no addresses, and changes nothing', async () => {
    const before = await emails();

    const failure = (await db.runMigrations().then(
      () => null,
      (error: unknown) => error,
    )) as Error | null;

    expect(failure?.message).toMatch(
      /1 email address\(es\) belong to more than one account/,
    );
    expect(failure?.message).toContain(`${ids.firstDup}, ${ids.secondDup}`);
    expect(failure?.message).not.toMatch(/@/);
    expect(await emails()).toEqual(before);
    expect(await indexExists()).toBe(false);
    expect(await lastMigration()).toBe('VerificationCodes1798123900708');
  });

  it('lowercases and trims the stored emails and adds the unique index once the collision is resolved by hand', async () => {
    await db.query(`UPDATE users SET email = 'other@user.test' WHERE id = $1`, [
      ids.secondDup,
    ]);

    await db.runMigrations();

    expect(await emails()).toEqual(
      [
        { id: ids.clean, email: 'clean@user.test' },
        { id: ids.firstDup, email: 'dup@user.test' },
        { id: ids.mixed, email: 'mixed.case@user.test' },
        { id: ids.secondDup, email: 'other@user.test' },
        { id: ids.spaced, email: 'spaced@user.test' },
      ].sort((a, b) => a.email.localeCompare(b.email)),
    );
    expect(
      await rows(
        `SELECT new_email FROM verification_codes WHERE user_id = $1`,
        [ids.clean],
      ),
    ).toEqual([{ new_email: 'new.address@user.test' }]);
    expect(await indexExists()).toBe(true);
    await expect(
      db.query(`UPDATE users SET email = 'CLEAN@user.test' WHERE id = $1`, [
        ids.mixed,
      ]),
    ).rejects.toThrow(/users_email_lower_idx/);
  });

  it('drops the index when reverted, keeps the emails lowercased, and migrates again', async () => {
    await db.undoLastMigration();

    expect(await indexExists()).toBe(false);
    expect(
      await rows(`SELECT email FROM users WHERE id = $1`, [ids.mixed]),
    ).toEqual([{ email: 'mixed.case@user.test' }]);

    await db.runMigrations();
    expect(await indexExists()).toBe(true);
    expect(await lastMigration()).toBe('NormalizeUserEmails1798128114729');
  });

  it('lets an account stored in mixed case log in through the API afterwards, in any casing', async () => {
    await db.destroy();
    db = await connect(MIGRATIONS);
    await db.runMigrations();
    const ctx = await createE2eApp({ DATABASE_URL: url });
    try {
      const logIn = (email: string, password = 'Passw0rd') =>
        request(ctx.app.getHttpServer())
          .post('/api/v1/auth/log-in')
          .send({ email, password });

      for (const email of [
        'Mixed.Case@User.TEST',
        'mixed.case@user.test',
        ' MIXED.CASE@USER.TEST ',
      ]) {
        const res = await logIn(email).expect(201);
        expect(
          (res.body as { data: { user: { id: string } } }).data.user.id,
        ).toBe(ids.mixed);
      }
      await logIn('mixed.case@user.test', 'Wrong-Passw0rd').expect(401);
    } finally {
      await ctx.app.close();
    }
  });
});
