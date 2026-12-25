import { randomUUID } from 'crypto';
import { DataSource, getMetadataArgsStorage } from 'typeorm';
import dataSource from '../src/database/data-source.js';
import { createE2eApp } from './e2e-app.js';
import { postgresConnectionOptions } from '../src/config/database.config.js';
import { MIGRATIONS } from '../src/database/migrations/index.js';
import { User } from '../src/modules/identity/entities/user.entity.js';

const BEFORE = MIGRATIONS.findIndex(
  (migration) => migration.name === 'SessionVersion1798214400001',
);

const COLUMNS = [
  ['companies', 'created_at'],
  ['companies', 'updated_at'],
  ['notifications', 'created_at'],
  ['notifications', 'updated_at'],
  ['users', 'changed_password_at'],
  ['users', 'created_at'],
  ['users', 'hire_date'],
  ['users', 'updated_at'],
] as const;

// Stored timestamps are UTC. The database session runs in another time zone on purpose: the
// conversion must not depend on it. It runs on a database of its own.
describe('Timestamps migration (e2e)', () => {
  const database = `migrate_timestamps_${Date.now()}`;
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
      extra: {
        onConnect: (client: { query(sql: string): Promise<unknown> }) =>
          client.query(`SET TIME ZONE 'Africa/Cairo'`),
      },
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
  const columnTypes = async () =>
    Object.fromEntries(
      (
        await rows<{ column: string; type: string; default: string | null }>(
          `SELECT table_name || '.' || column_name AS "column", data_type AS type, column_default AS default
           FROM information_schema.columns WHERE table_schema = 'public'`,
        )
      ).map((row) => [row.column, [row.type, row.default]]),
    );
  // The stored values as UTC text, to the microsecond, whatever the column type.
  const stored = async (type: string) =>
    Promise.all(
      COLUMNS.map(([table, column]) =>
        rows(
          `SELECT id, to_char(${type === 'timestamp' ? column : `${column} AT TIME ZONE 'UTC'`}, 'YYYY-MM-DD HH24:MI:SS.US') AS value
           FROM ${table} ORDER BY id`,
        ),
      ),
    );
  const defaultsNow = async () => {
    const [{ recent }] = await rows<{ recent: boolean }>(
      `WITH added AS (
         INSERT INTO users (name, password, role) VALUES ('Now', '$scrypt$x', 'admin')
         RETURNING created_at, updated_at, hire_date
       )
       SELECT abs(extract(epoch FROM created_at - clock_timestamp())) < 60
          AND abs(extract(epoch FROM updated_at - clock_timestamp())) < 60
          AND abs(extract(epoch FROM hire_date - clock_timestamp())) < 60 AS recent
       FROM added`,
    );
    await db.query(`DELETE FROM users WHERE name = 'Now'`);
    return recent;
  };

  const company = randomUUID();
  const changedAt = '2026-03-29 01:30:00.123456';

  let before: Awaited<ReturnType<typeof stored>>;
  let typesBefore: Awaited<ReturnType<typeof columnTypes>>;

  beforeAll(async () => {
    await admin(`CREATE DATABASE ${database}`);
    await admin(`ALTER DATABASE ${database} SET timezone TO 'Africa/Cairo'`);
    db = await connect(MIGRATIONS.slice(0, BEFORE));
    await db.runMigrations();

    await db.query(
      `INSERT INTO companies (id, name, name_ar, name_en, email, phone, whatsapp, commercial_register_number, country, political_manager, tax_number, legal_entity_name, city, created_at, updated_at)
       VALUES ($1, 'Acme', 'Acme', 'Acme', 'acme@company.test', '0', '0', 'CR', 'EG', 'M', 'TAX', 'Acme', 'Cairo', '2026-01-01 00:00:00', '2026-04-24 22:30:00.5')`,
      [company],
    );
    // Around midnight, year ends and Cairo's clock changes, with and without a password change.
    const times = [
      ['2025-12-31 23:59:59.999999', changedAt],
      ['2026-04-23 22:00:00', null],
      ['2026-04-23 21:59:59.999', '2026-10-29 21:30:00'],
      ['2020-02-29 12:00:00', '1999-12-31 23:59:59'],
    ];
    for (const [index, [createdAt, changed]] of times.entries()) {
      await db.query(
        `INSERT INTO users (id, name, email, password, role, company_id, job_id, created_at, updated_at, hire_date, changed_password_at)
         VALUES ($1, 'U', $2, '$scrypt$x', 'user', $3, $4, $5, $5, $5, $6)`,
        [
          randomUUID(),
          `u${index}@user.test`,
          company,
          index + 1,
          createdAt,
          changed,
        ],
      );
      await db.query(
        `INSERT INTO notifications (title, message, company_id, created_at, updated_at) VALUES ('N', 'm', $1, $2, $2)`,
        [company, createdAt],
      );
    }
    before = await stored('timestamp');
    typesBefore = await columnTypes();
    await db.destroy();
    db = await connect(MIGRATIONS);
  });

  afterAll(async () => {
    await db?.destroy();
    await admin(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
  });

  const expectMigrated = async () => {
    const types = await columnTypes();
    for (const [table, column] of COLUMNS) {
      expect(types[`${table}.${column}`][0]).toBe('timestamp with time zone');
    }
    expect(types['users.session_version']).toEqual(['integer', '0']);
    expect(await stored('timestamptz')).toEqual(before);
    expect(await defaultsNow()).toBe(true);
  };

  it('keeps every stored instant, read as UTC, and new rows get the current time', async () => {
    await db.runMigrations();

    await expectMigrated();
    const [row] = await rows<{ changed_password_at: Date }>(
      `SELECT changed_password_at FROM users WHERE email = 'u0@user.test'`,
    );
    expect(row.changed_password_at.toISOString()).toBe(
      '2026-03-29T01:30:00.123Z',
    );
  });

  it('leaves no application table with a timestamp column without a time zone', async () => {
    const withoutZone = await rows<{ column: string }>(
      `SELECT table_name || '.' || column_name AS "column" FROM information_schema.columns
       WHERE table_schema = 'public' AND data_type = 'timestamp without time zone'`,
    );
    expect(withoutZone).toEqual([]);

    const types = dataSource.options.entities as (abstract new () => object)[];
    const dates = getMetadataArgsStorage().columns.filter(
      (column) =>
        types.includes(column.target as (typeof types)[number]) &&
        (['createDate', 'updateDate', 'deleteDate'].includes(column.mode) ||
          /^(timestamp|datetime)/.test(String(column.options.type))),
    );
    expect(dates.length).toBeGreaterThan(10);
    for (const { target, propertyName, options } of dates) {
      expect(
        options.type,
        `${(target as { name: string }).name}.${propertyName}`,
      ).toBe('timestamptz');
    }
  });

  it('restores the old columns and values when reverted, and migrates again without a shift', async () => {
    await db.undoLastMigration();
    await db.undoLastMigration();

    expect(await columnTypes()).toEqual(typesBefore);
    expect(await stored('timestamp')).toEqual(before);

    await db.runMigrations();
    await expectMigrated();
  });

  it('leaves no difference between the entities and the migrated schema', async () => {
    const ctx = await createE2eApp({ DATABASE_URL: url });
    try {
      const drift = await ctx.dataSource.driver.createSchemaBuilder().log();
      expect(drift.upQueries.map((query) => query.query)).toEqual([]);
      // The database's own zone is Cairo's; the app's connections are not.
      expect(await ctx.dataSource.query('SHOW TimeZone')).toEqual([
        { TimeZone: 'UTC' },
      ]);
      const user = await ctx.dataSource
        .getRepository(User)
        .findOneByOrFail({ email: 'u0@user.test' });
      expect(user.changedPasswordAt?.toISOString()).toBe(
        '2026-03-29T01:30:00.123Z',
      );
    } finally {
      await ctx.app.close();
    }
  });
});
