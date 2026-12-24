import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { postgresConnectionOptions } from '../src/config/database.config.js';
import { MIGRATIONS } from '../src/database/migrations/index.js';

const indexOf = (name: string) =>
  MIGRATIONS.findIndex((migration) => migration.name === name);
const BEFORE_P6 = indexOf('NormalizedTables1796493057685');
const THROUGH_P6 = indexOf('ForeignKeysAndUniqueIndexes1796493057686') + 1;
const THROUGH_VERIFICATION = indexOf('VerificationCodes1798123900708') + 1;

// Data written in the old shape must come through the move to the new tables, both ways.
// It runs on a database of its own: the shared one is already migrated.
describe('Normalization migrations (e2e)', () => {
  const database = `migrate_${Date.now()}`;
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

  const columnExists = async (table: string, column: string) =>
    (
      await rows(
        `SELECT 1 FROM information_schema.columns WHERE table_name = $1 AND column_name = $2`,
        [table, column],
      )
    ).length > 0;

  const ids = {
    company: randomUUID(),
    older: randomUUID(),
    newer: randomUUID(),
    root: randomUUID(),
    extraRoot: randomUUID(),
    notification: randomUUID(),
    orphaned: randomUUID(),
    gone: randomUUID(),
  };

  beforeAll(async () => {
    await admin(`CREATE DATABASE ${database}`);
    const legacy = await connect(MIGRATIONS.slice(0, BEFORE_P6));
    await legacy.runMigrations();
    db = legacy;

    await db.query(
      `INSERT INTO companies (id, name, name_ar, name_en, email, phone, whatsapp, commercial_register_number, country, political_manager, tax_number, legal_entity_name, city, created_by)
       VALUES ($1, 'Acme', 'Acme', 'Acme', 'acme@company.test', '0', '0', 'CR', 'EG', 'M', 'TAX', 'Acme', 'Cairo', $2)`,
      [ids.company, ids.gone],
    );
    const user = (
      id: string,
      email: string,
      role: string,
      fields: Record<string, string | null>,
    ) =>
      db.query(
        `INSERT INTO users (id, name, email, password, role, company_id, fcm_tokens, password_reset_code, password_reset_code_expires_at, password_reset_code_verified, reset_code_requests, updated_at)
         VALUES ($1, 'U', $2, '$scrypt$x', $3, $4, $5::json, $6, $7::timestamp, $8::boolean, $9::json, $10::timestamp)`,
        [
          id,
          email,
          role,
          role === 'user' ? ids.company : null,
          fields.fcm ?? '[]',
          fields.code ?? null,
          fields.expires ?? null,
          fields.verified ?? null,
          fields.requests ?? '[]',
          fields.updated ?? '2026-01-01',
        ],
      );
    await user(ids.older, 'older@user.test', 'user', {
      fcm: '["t1", "shared", ""]',
      code: 'hash-1',
      expires: '2026-12-05 10:10:00',
      verified: 'true',
      requests: '["2026-12-05T10:00:00.000Z", "not a date"]',
      updated: '2026-01-01',
    });
    await user(ids.newer, 'newer@user.test', 'user', {
      fcm: '["shared", "t2"]',
      requests: '{"unexpected": true}',
      updated: '2026-06-01',
    });
    await user(ids.root, 'root@user.test', 'super-admin', { fcm: '"oops"' });
    await user(ids.extraRoot, 'extra@user.test', 'super-admin', {});

    await db.query(
      `INSERT INTO notifications (id, title, message, from_user_id, to_user, to_role, company_id, status)
       VALUES ($1, 'Both', 'm', $2, $3::jsonb, '["user", "owner", "user"]', $4, 'read'),
              ($5, 'Orphan', 'm', $6, '{"not": "an array"}', '[]', $6, 'unread')`,
      [
        ids.notification,
        ids.root,
        JSON.stringify([ids.older, ids.newer, ids.gone]),
        ids.company,
        ids.orphaned,
        ids.gone,
      ],
    );
  });

  afterAll(async () => {
    await db?.destroy();
    await admin(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
  });

  it('stops, and changes nothing, while more than one super admin exists', async () => {
    await db.destroy();
    db = await connect(MIGRATIONS.slice(0, THROUGH_P6));

    await expect(db.runMigrations()).rejects.toThrow(/2 super admins found/);
    expect(await columnExists('users', 'fcm_tokens')).toBe(true);
    expect(await columnExists('user_fcm_tokens', 'token')).toBe(false);
  });

  it('moves the data into the new tables and drops the old columns', async () => {
    await db.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [
      ids.extraRoot,
    ]);

    await db.runMigrations();

    expect(
      await rows(`SELECT token, user_id FROM user_fcm_tokens ORDER BY token`),
    ).toEqual([
      { token: 'shared', user_id: ids.newer },
      { token: 't1', user_id: ids.older },
      { token: 't2', user_id: ids.newer },
    ]);
    expect(
      await rows(
        `SELECT notification_id, user_id FROM notification_target_users ORDER BY user_id`,
      ),
    ).toEqual(
      [ids.older, ids.newer]
        .sort()
        .map((user_id) => ({ notification_id: ids.notification, user_id })),
    );
    expect(
      await rows(`SELECT notification_id, role FROM notification_target_roles`),
    ).toEqual([{ notification_id: ids.notification, role: 'user' }]);
    expect(
      await rows(
        `SELECT user_id, code_hash, verified FROM password_reset_codes`,
      ),
    ).toEqual([{ user_id: ids.older, code_hash: 'hash-1', verified: true }]);
    expect(
      await rows<{ user_id: string; requested_at: Date }>(
        `SELECT user_id, requested_at FROM password_reset_requests`,
      ),
    ).toEqual([
      {
        user_id: ids.older,
        requested_at: new Date('2026-12-05T10:00:00.000Z'),
      },
    ]);

    for (const [table, column] of [
      ['users', 'fcm_tokens'],
      ['users', 'password_reset_code'],
      ['users', 'reset_code_requests'],
      ['users', 'refresh_token'],
      ['notifications', 'to_user'],
      ['notifications', 'status'],
    ]) {
      expect(await columnExists(table, column)).toBe(false);
    }
  });

  it('clears references to rows that are gone, and adds the foreign keys', async () => {
    expect(
      await rows(
        `SELECT from_user_id, company_id FROM notifications WHERE id = $1`,
        [ids.orphaned],
      ),
    ).toEqual([{ from_user_id: null, company_id: null }]);
    expect(
      await rows(`SELECT created_by FROM companies WHERE id = $1`, [
        ids.company,
      ]),
    ).toEqual([{ created_by: null }]);

    await expect(
      db.query(`UPDATE notifications SET company_id = $1 WHERE id = $2`, [
        randomUUID(),
        ids.notification,
      ]),
    ).rejects.toThrow(/foreign key/);
    await expect(
      db.query(`UPDATE companies SET updated_by = $1 WHERE id = $2`, [
        randomUUID(),
        ids.company,
      ]),
    ).rejects.toThrow(/foreign key/);
  });

  it('keeps one unique constraint per column, and allows one super admin', async () => {
    const indexes = await rows<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE tablename IN ('users', 'companies') AND indexname LIKE 'IDX_%'`,
    );
    expect(indexes.map((index) => index.indexname)).not.toContain(
      'IDX_97672ac88f789774dd47f7c8be',
    );
    await expect(
      db.query(`UPDATE users SET email = 'newer@user.test' WHERE id = $1`, [
        ids.older,
      ]),
    ).rejects.toThrow(/unique/);

    await expect(
      db.query(`UPDATE users SET role = 'super-admin' WHERE id = $1`, [
        ids.extraRoot,
      ]),
    ).rejects.toThrow(/users_single_super_admin_idx/);
  });

  it('removes a user with their tokens, targets and reset data, and keeps what they sent', async () => {
    await db.query(`DELETE FROM users WHERE id = $1`, [ids.older]);

    for (const table of [
      'user_fcm_tokens',
      'notification_target_users',
      'password_reset_codes',
      'password_reset_requests',
    ]) {
      expect(
        await rows(`SELECT 1 FROM ${table} WHERE user_id = $1`, [ids.older]),
      ).toEqual([]);
    }

    await db.query(`DELETE FROM users WHERE id = $1`, [ids.root]);
    expect(
      await rows(`SELECT from_user_id FROM notifications WHERE id = $1`, [
        ids.notification,
      ]),
    ).toEqual([{ from_user_id: null }]);
  });

  it('puts the data back when reverted, and migrates again', async () => {
    await db.undoLastMigration();
    await db.undoLastMigration();

    expect(
      await rows(`SELECT fcm_tokens FROM users WHERE id = $1`, [ids.newer]),
    ).toEqual([{ fcm_tokens: expect.arrayContaining(['shared', 't2']) }]);
    expect(
      await rows(`SELECT to_user, to_role FROM notifications WHERE id = $1`, [
        ids.notification,
      ]),
    ).toEqual([{ to_user: [ids.newer], to_role: ['user'] }]);

    await db.runMigrations();
    expect(
      await rows(`SELECT token FROM user_fcm_tokens ORDER BY token`),
    ).toEqual([{ token: 'shared' }, { token: 't2' }]);
  });

  it('moves reset requests into the verification tables, and back', async () => {
    await db.query(
      `INSERT INTO password_reset_codes (user_id, code_hash, expires_at) VALUES ($1, 'h', now())`,
      [ids.newer],
    );
    await db.query(
      `INSERT INTO password_reset_requests (user_id, requested_at) VALUES ($1, now())`,
      [ids.newer],
    );
    const requestsBefore = await rows(
      `SELECT user_id, requested_at FROM password_reset_requests ORDER BY requested_at`,
    );
    await db.destroy();
    db = await connect(MIGRATIONS.slice(0, THROUGH_VERIFICATION));

    await db.runMigrations();

    expect(
      await rows(
        `SELECT user_id, requested_at FROM verification_requests WHERE purpose = 'password-reset' ORDER BY requested_at`,
      ),
    ).toEqual(requestsBefore);
    expect(await rows(`SELECT 1 FROM verification_codes`)).toEqual([]);
    expect(await columnExists('password_reset_codes', 'user_id')).toBe(false);

    await db.query(
      `INSERT INTO verification_requests (user_id, purpose, requested_at) VALUES ($1, 'email-change', now())`,
      [ids.newer],
    );
    await db.undoLastMigration();

    expect(
      await rows(
        `SELECT user_id, requested_at FROM password_reset_requests ORDER BY requested_at`,
      ),
    ).toEqual(requestsBefore);
    expect(await columnExists('password_reset_codes', 'verified')).toBe(true);
    expect(await columnExists('verification_codes', 'user_id')).toBe(false);
  });
});
