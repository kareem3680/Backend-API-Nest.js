import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager, LessThanOrEqual } from 'typeorm';
import {
  AuthenticationStorage,
  type RefreshTokenRecord,
  type RefreshTokenStore,
} from '@nestjs/authentication';
import { RefreshToken } from '../../entities/refresh-token.entity.js';

@Injectable()
export class TypeOrmRefreshTokenStore implements RefreshTokenStore {
  constructor(
    private readonly dataSource: DataSource,
    storage: AuthenticationStorage,
  ) {
    storage.registerSource({ refreshTokens: this });
  }

  async getRefreshToken(id: string): Promise<RefreshTokenRecord | undefined> {
    const row = await this.dataSource
      .getRepository(RefreshToken)
      .findOneBy({ id });
    if (!row) {
      return undefined;
    }

    return {
      id: row.id,
      familyId: row.familyId,
      userId: row.userId,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      familyExpiresAt: row.familyExpiresAt,
      ...(row.usedAt && { usedAt: row.usedAt }),
      ...(row.claims && { claims: row.claims }),
    };
  }

  async saveRefreshToken(record: RefreshTokenRecord): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      await manager
        .createQueryBuilder()
        .insert()
        .into(RefreshToken)
        .values({
          id: record.id,
          familyId: record.familyId,
          userId: record.userId,
          createdAt: record.createdAt,
          expiresAt: record.expiresAt,
          familyExpiresAt: record.familyExpiresAt,
          usedAt: record.usedAt ?? null,
          claims: () => ':claims',
        })
        .setParameter(
          'claims',
          record.claims ? JSON.stringify(record.claims) : null,
        )
        .execute();
      await this.deleteExpiredFamilies(manager, record.createdAt);
    });
  }

  async markRefreshTokenUsed(id: string, at: Date): Promise<boolean> {
    // Conditional update: of two concurrent refreshes with the same token, only one wins.
    const result = await this.dataSource
      .createQueryBuilder()
      .update(RefreshToken)
      .set({ usedAt: at })
      .where('id = :id AND used_at IS NULL', { id })
      .execute();
    return result.affected === 1;
  }

  async revokeRefreshTokenFamily(familyId: string): Promise<void> {
    await this.revoke('familyId', familyId);
  }

  async isRefreshTokenFamilyRevoked(familyId: string): Promise<boolean> {
    return this.dataSource
      .getRepository(RefreshToken)
      .existsBy({ familyId, revoked: true });
  }

  async revokeUserRefreshTokens(userId: string): Promise<void> {
    await this.revoke('userId', userId);
  }

  // Rows are locked in id order first, so parallel revocations cannot deadlock.
  private async revoke(
    column: 'familyId' | 'userId',
    value: string,
  ): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const ids = await this.lockIds(manager, column, value);
      if (ids.length > 0) {
        await manager.update(RefreshToken, ids, { revoked: true });
      }
    });
  }

  private async deleteExpiredFamilies(
    manager: EntityManager,
    now: Date,
  ): Promise<void> {
    const expired = await manager
      .getRepository(RefreshToken)
      .createQueryBuilder('token')
      .select('token.id', 'id')
      .where({ familyExpiresAt: LessThanOrEqual(now) })
      .orderBy('token.id')
      .setLock('pessimistic_write')
      .getRawMany<{ id: string }>();
    if (expired.length > 0) {
      await manager.delete(
        RefreshToken,
        expired.map((row) => row.id),
      );
    }
  }

  private async lockIds(
    manager: EntityManager,
    column: 'familyId' | 'userId',
    value: string,
  ): Promise<string[]> {
    const rows = await manager
      .getRepository(RefreshToken)
      .createQueryBuilder('token')
      .select('token.id', 'id')
      .where({ [column]: value })
      .orderBy('token.id')
      .setLock('pessimistic_write')
      .getRawMany<{ id: string }>();
    return rows.map((row) => row.id);
  }
}
