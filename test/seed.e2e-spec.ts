import { DataSource } from 'typeorm';
import { NestFactory } from '@nestjs/core';
import { INestApplicationContext } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { postgresConnectionOptions } from '../src/config/database.config.js';
import { SeedModule } from '../src/database/seeds/seed.module.js';
import { SuperAdminSeeder } from '../src/database/seeds/super-admin.seeder.js';
import { User } from '../src/modules/identity/entities/user.entity.js';
import { Company } from '../src/modules/identity/entities/company.entity.js';

// The shared e2e database already holds the super admin of the other suites, so the seed runs
// against a database of its own, created and migrated here.
describe('Super admin seed (e2e)', () => {
  const sharedUrl = process.env.DATABASE_URL!;
  const seedDatabase = `seed_${Date.now()}`;
  const seedUrl = Object.assign(new URL(sharedUrl), {
    pathname: `/${seedDatabase}`,
  }).toString();
  let schema: DataSource;

  const admin = async (sql: string) => {
    const shared = new DataSource({
      ...postgresConnectionOptions((key) => process.env[key]),
      migrationsRun: false,
    });
    await shared.initialize();
    try {
      await shared.query(sql);
    } finally {
      await shared.destroy();
    }
  };

  const withSeedContext = async <T>(
    env: Record<string, string>,
    run: (context: INestApplicationContext) => Promise<T>,
  ): Promise<T> => {
    const saved = { ...process.env };
    Object.assign(process.env, { DATABASE_URL: seedUrl, ...env });
    const context = await NestFactory.createApplicationContext(SeedModule, {
      logger: false,
    });
    try {
      return await run(context);
    } finally {
      await context.close();
      process.env = saved;
    }
  };

  const seed = (env: Record<string, string>) =>
    withSeedContext(env, (context) => context.get(SuperAdminSeeder).run());

  const superAdmins = () =>
    schema.getRepository(User).find({
      where: { role: 'super-admin' },
      select: { id: true, email: true, password: true, companyId: true },
    });

  beforeAll(async () => {
    await admin(`CREATE DATABASE ${seedDatabase}`);
    schema = new DataSource({
      ...postgresConnectionOptions((key) =>
        key === 'DATABASE_URL' ? seedUrl : process.env[key],
      ),
      entities: [User, Company],
      migrationsRun: false,
    });
    await schema.initialize();
    await schema.runMigrations();
  });

  afterAll(async () => {
    await schema?.destroy();
    await admin(`DROP DATABASE IF EXISTS ${seedDatabase} WITH (FORCE)`);
  });

  it('refuses an email that belongs to another user, and creates nothing', async () => {
    await schema.query(
      `INSERT INTO users (name, email, password, role) VALUES ('Taken', 'taken@seed.test', $1, 'user')`,
      [await new PasswordHasher({ logN: 10 }).hash('Passw0rd')],
    );

    await expect(
      seed({
        SUPER_ADMIN_EMAIL: 'taken@seed.test',
        SUPER_ADMIN_PASSWORD: 'Passw0rd',
      }),
    ).rejects.toThrow('belongs to an existing user');
    await expect(superAdmins()).resolves.toEqual([]);
  });

  it('creates the super admin with a scrypt hash that verifies', async () => {
    const result = await seed({
      SUPER_ADMIN_EMAIL: 'root@seed.test',
      SUPER_ADMIN_PASSWORD: 'First-passw0rd',
    });

    expect(result.status).toBe('created');
    const [created] = await superAdmins();
    expect(created).toMatchObject({
      id: result.userId,
      email: 'root@seed.test',
      companyId: null,
    });
    expect(created.password).toMatch(/^\$scrypt\$/);
    await expect(
      new PasswordHasher().verify('First-passw0rd', created.password),
    ).resolves.toBe(true);
  });

  it('leaves an existing super admin unchanged on later runs', async () => {
    const [before] = await superAdmins();

    const result = await seed({
      SUPER_ADMIN_EMAIL: 'other@seed.test',
      SUPER_ADMIN_PASSWORD: 'Second-passw0rd',
    });

    expect(result).toEqual({ status: 'exists', userId: before.id });
    await expect(superAdmins()).resolves.toEqual([before]);
  });

  it('creates one super admin when two seeds run at once', async () => {
    await schema.query(`DELETE FROM users WHERE role = 'super-admin'`);
    const env = {
      SUPER_ADMIN_EMAIL: 'twin@seed.test',
      SUPER_ADMIN_PASSWORD: 'Passw0rd',
    };

    const results = await withSeedContext(env, (context) => {
      const seeder = context.get(SuperAdminSeeder);
      return Promise.all([seeder.run(), seeder.run()]);
    });

    expect(results.map((result) => result.status).sort()).toEqual([
      'created',
      'exists',
    ]);
    await expect(superAdmins()).resolves.toHaveLength(1);
  });
});
