import { DataSource } from 'typeorm';
import { AuthenticationStorage } from '@nestjs/authentication';
import { authenticationStoreContract } from '@nestjs/authentication/testing';
import { postgresConnectionOptions } from '../src/config/database.config.js';
import { User } from '../src/modules/identity/entities/user.entity.js';
import { Company } from '../src/modules/identity/entities/company.entity.js';
import { RefreshToken } from '../src/modules/identity/entities/refresh-token.entity.js';
import { Notification } from '../src/modules/notifications/entities/notification.entity.js';
import { NotificationRead } from '../src/modules/notifications/entities/notification-read.entity.js';
import { TypeOrmRefreshTokenStore } from '../src/modules/identity/auth/stores/typeorm-refresh-token.store.js';

describe('TypeOrmRefreshTokenStore (PostgreSQL)', () => {
  let dataSource: DataSource;

  beforeAll(async () => {
    dataSource = new DataSource({
      ...postgresConnectionOptions((key) => process.env[key]),
      migrationsRun: false,
      entities: [User, Company, Notification, NotificationRead, RefreshToken],
    });
    await dataSource.initialize();
    await dataSource.runMigrations();
  });

  afterAll(async () => {
    await dataSource?.destroy();
  });

  const emptyStore = async () => {
    await dataSource.query('TRUNCATE refresh_tokens');
    return {
      refreshTokens: new TypeOrmRefreshTokenStore(
        dataSource,
        new AuthenticationStorage(),
      ),
    };
  };

  for (const contractCase of authenticationStoreContract(emptyStore, {
    contracts: ['refreshTokens'],
    concurrent: true,
    maxPending: 3,
  })) {
    it(contractCase.name, () => contractCase.run());
  }

  it('registers itself as the refresh token store', () => {
    const storage = new AuthenticationStorage();
    const store = new TypeOrmRefreshTokenStore(dataSource, storage);

    expect(storage.refreshTokens).toBe(store);
  });

  const record = (
    id: string,
    familyId: string,
    userId: string,
    familyExpiresAt: Date,
  ) => ({
    id,
    familyId,
    userId,
    createdAt: new Date(),
    expiresAt: familyExpiresAt,
    familyExpiresAt,
  });

  it('revokes overlapping rows in parallel without deadlocks', async () => {
    const { refreshTokens: store } = await emptyStore();
    const later = new Date(Date.now() + 60_000);
    for (let i = 0; i < 20; i++) {
      await store.saveRefreshToken(
        record(`token-${i}`, `family-${i % 4}`, 'user-1', later),
      );
    }

    await Promise.all([
      ...Array.from({ length: 4 }, () =>
        store.revokeUserRefreshTokens('user-1'),
      ),
      ...Array.from({ length: 4 }, (_, i) =>
        store.revokeRefreshTokenFamily(`family-${i}`),
      ),
    ]);

    for (let i = 0; i < 4; i++) {
      expect(await store.isRefreshTokenFamilyRevoked(`family-${i}`)).toBe(true);
    }
  });

  it('deletes expired families when a token is saved', async () => {
    const { refreshTokens: store } = await emptyStore();
    await store.saveRefreshToken(
      record('old', 'old-family', 'user-1', new Date(Date.now() - 1000)),
    );
    await store.saveRefreshToken(
      record('new', 'new-family', 'user-1', new Date(Date.now() + 60_000)),
    );

    expect(await store.getRefreshToken('old')).toBeUndefined();
    expect(await store.getRefreshToken('new')).toBeDefined();
  });

  it('matches the entities after the migrations', async () => {
    const pending = await dataSource.driver.createSchemaBuilder().log();

    expect(pending.upQueries.map((query) => query.query)).toEqual([]);
  });
});
