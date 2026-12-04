import { Injectable } from '@nestjs/common';
import {
  type LockAcquireResult,
  type LockStore,
  LocksStorage,
} from '@nestjs/locks';
import { DataSource } from 'typeorm';
import { Lock } from './entities/lock.entity.js';

const LIVE = 'expires_at > clock_timestamp()';
const expiresIn = (param: string) =>
  `clock_timestamp() + ${param}::bigint * interval '1 millisecond'`;

@Injectable()
export class TypeOrmLockStore implements LockStore {
  constructor(
    private readonly dataSource: DataSource,
    storage: LocksStorage,
  ) {
    storage.registerSource(this);
  }

  // One statement: inserts a free key or takes over a released/expired one; a live lock makes it return no row.
  async acquire(
    key: string,
    owner: string,
    ttl: number,
  ): Promise<LockAcquireResult> {
    const rows: { fencing_token: string }[] = await this.dataSource.query(
      `INSERT INTO locks (key, owner, fencing_token, expires_at)
       VALUES ($1, $2, nextval('locks_fencing_token_seq'), ${expiresIn('$3')})
       ON CONFLICT (key) DO UPDATE
         SET owner = EXCLUDED.owner,
             fencing_token = greatest(nextval('locks_fencing_token_seq'), locks.fencing_token + 1),
             expires_at = EXCLUDED.expires_at
         WHERE locks.owner IS NULL OR locks.expires_at <= clock_timestamp()
       RETURNING fencing_token`,
      [key, owner, ttl],
    );
    return rows.length === 1
      ? { acquired: true, fencingToken: Number(rows[0].fencing_token) }
      : { acquired: false };
  }

  async renew(key: string, owner: string, ttl: number): Promise<boolean> {
    const result = await this.dataSource
      .createQueryBuilder()
      .update(Lock)
      .set({ expiresAt: () => expiresIn(':ttl') })
      .where({ key, owner })
      .andWhere(LIVE)
      .setParameter('ttl', ttl)
      .execute();
    return result.affected === 1;
  }

  async release(key: string, owner: string): Promise<boolean> {
    const result = await this.dataSource
      .createQueryBuilder()
      .update(Lock)
      .set({ owner: null })
      .where({ key, owner })
      .andWhere(LIVE)
      .execute();
    return result.affected === 1;
  }
}
