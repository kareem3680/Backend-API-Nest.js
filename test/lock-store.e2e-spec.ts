import { DataSource } from 'typeorm';
import { LocksStorage } from '@nestjs/locks';
import { lockStoreContract } from '@nestjs/locks/testing';
import { postgresConnectionOptions } from '../src/config/database.config.js';
import { Lock } from '../src/shared/locks/entities/lock.entity.js';
import { TypeOrmLockStore } from '../src/shared/locks/typeorm-lock.store.js';

describe('TypeOrmLockStore (e2e)', () => {
  const dataSource = new DataSource({
    ...postgresConnectionOptions((key) => process.env[key]),
    entities: [Lock],
    poolSize: 20,
  });
  let store: TypeOrmLockStore;

  beforeAll(async () => {
    await dataSource.initialize();
    await dataSource.runMigrations();
    store = new TypeOrmLockStore(dataSource, new LocksStorage());
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  for (const contractCase of lockStoreContract(() => store, {
    concurrent: { callers: 32 },
  })) {
    it(contractCase.name, contractCase.run);
  }

  it('keeps growing a key fencing token after the sequence is reset', async () => {
    const key = `reset-${Date.now()}`;
    const first = await store.acquire(key, 'owner-1', 60_000);
    await store.release(key, 'owner-1');
    await dataSource.query(`ALTER SEQUENCE locks_fencing_token_seq RESTART`);

    const second = await store.acquire(key, 'owner-2', 60_000);

    expect(first.acquired && second.acquired).toBe(true);
    if (first.acquired && second.acquired) {
      expect(second.fencingToken).toBeGreaterThan(first.fencingToken);
    }
  });
});
