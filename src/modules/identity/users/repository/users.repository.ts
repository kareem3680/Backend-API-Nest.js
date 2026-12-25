import { BadRequestException, Injectable } from '@nestjs/common';
import { t } from '@nestjs/i18n';
import { InjectRepository } from '@nestjs/typeorm';
import {
  Repository,
  DataSource,
  EntityManager,
  In,
  SelectQueryBuilder,
} from 'typeorm';
import { User } from '../../entities/user.entity.js';
import { UserFcmToken } from '../../entities/user-fcm-token.entity.js';
import { Company } from '../../entities/company.entity.js';
import { BaseRepository } from '../../../../shared/database/base.repository.js';
import { PaginatedResponseDto } from '../../../../common/dto/paginated-response.dto.js';
import { UserResponseDto } from '../dto/user-response.dto.js';
import type { UserTokenInfo } from '../../../../shared/push/interfaces/push.interface.js';
import type { UserRole } from '../../../../common/constants/index.js';
import { passwordVersionOf } from '../../auth/session-validation.js';

@Injectable()
export class UsersRepository extends BaseRepository<User> {
  constructor(
    @InjectRepository(User)
    repository: Repository<User>,
    @InjectRepository(UserFcmToken)
    private readonly fcmTokens: Repository<UserFcmToken>,
    private dataSource: DataSource,
  ) {
    super(repository);
  }

  async createUserWithJobId(
    userData: Partial<User>,
    inTransaction?: (manager: EntityManager, user: User) => unknown,
  ): Promise<User> {
    return this.dataSource.transaction(async (manager) => {
      const jobId = userData.companyId
        ? await this.allocateJobId(manager, userData.companyId)
        : null;

      const user = manager.create(User, {
        ...userData,
        jobId,
      });

      const saved = await manager.save(user);
      await inTransaction?.(manager, saved);
      return saved;
    });
  }

  /** Changes the role and the company together: a global role has no company and no job id. */
  async changeRoleAndCompany(
    userId: string,
    role: UserRole,
    companyId: string | null,
  ): Promise<User> {
    return this.dataSource.transaction(async (manager) => {
      const jobId = companyId
        ? await this.allocateJobId(manager, companyId)
        : null;
      await manager.update(User, { id: userId }, { role, companyId, jobId });
      return manager.findOneByOrFail(User, { id: userId });
    });
  }

  // Serializes job id allocation per company and refuses a suspended or missing company.
  private async allocateJobId(
    manager: EntityManager,
    companyId: string,
  ): Promise<number> {
    const company = await manager.findOne(Company, {
      where: { id: companyId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!company?.active) {
      throw new BadRequestException(t('errors.user.companyUnavailable'));
    }

    const result = await manager
      .createQueryBuilder()
      .select('MAX(user.jobId)', 'max')
      .from(User, 'user')
      .where('user.companyId = :companyId', { companyId })
      .getRawOne<{ max: number | null }>();

    return (result?.max ?? 0) + 1;
  }

  async findWithCompany(id: string): Promise<User | null> {
    return this.repository.findOne({
      where: { id },
      relations: { company: true },
    });
  }

  async findByEmail(email: string): Promise<User | null> {
    return this.repository.findOne({ where: { email } });
  }

  async findByEmailWithPassword(email: string): Promise<User | null> {
    return this.repository.findOne({
      where: { email },
      select: {
        id: true,
        name: true,
        email: true,
        password: true,
        role: true,
        companyId: true,
        active: true,
        changedPasswordAt: true,
        jobId: true,
        company: { id: true, active: true },
      },
      relations: { company: true },
    });
  }

  /**
   * Gives the device token to this user, taking it from any other account, only while the
   * password version the sign-in verified is still current; false when it is not. The user row
   * is share-locked: a password change in progress is waited for, and one that starts later
   * waits until the device is stored, then removes it.
   */
  async assignFcmToken(
    userId: string,
    token: string,
    passwordVersion: number,
  ): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      const current = await manager.findOne(User, {
        where: { id: userId },
        select: { id: true, changedPasswordAt: true },
        lock: { mode: 'pessimistic_read' },
      });
      if (!current || passwordVersionOf(current) !== passwordVersion) {
        return false;
      }
      await manager
        .createQueryBuilder()
        .insert()
        .into(UserFcmToken)
        .values({ token, userId })
        .orUpdate(['user_id', 'created_at'], ['token'])
        .execute();
      return true;
    });
  }

  async removeFcmTokens(userId: string, tokens: string[]): Promise<void> {
    await this.fcmTokens.delete({ userId, token: In(tokens) });
  }

  async removeAllFcmTokens(userId: string): Promise<void> {
    await this.fcmTokens.delete({ userId });
  }

  async findPushRecipients(userIds: string[]): Promise<UserTokenInfo[]> {
    if (userIds.length === 0) {
      return [];
    }
    const rows = await this.fcmTokens.find({
      where: { userId: In(userIds) },
      select: { userId: true, token: true },
    });
    const tokensByUser = new Map<string, string[]>(
      userIds.map((id) => [id, []]),
    );
    for (const row of rows) {
      tokensByUser.get(row.userId)?.push(row.token);
    }
    return [...tokensByUser].map(([id, fcmTokens]) => ({ id, fcmTokens }));
  }

  async countByCompany(companyId: string): Promise<number> {
    return this.repository.count({ where: { companyId } });
  }

  async countByRole(companyId: string | null, role: string): Promise<number> {
    const where: Record<string, unknown> = { role };
    if (companyId) {
      where.companyId = companyId;
    }
    return this.repository.count({ where });
  }

  async findAndPaginateUsers(
    query: Record<string, unknown>,
    companyId: string | null = null,
  ): Promise<PaginatedResponseDto<UserResponseDto>> {
    const queryBuilder = this.createQueryBuilder('user');

    if (companyId) {
      queryBuilder.andWhere('user.companyId = :companyId', { companyId });
    }

    return this.paginateWithFiltersAndDto(
      queryBuilder,
      query,
      UserResponseDto,
      ['user.name', 'user.email'],
    );
  }

  async findAndPaginateUsersByCompany(
    query: Record<string, unknown>,
    companyId: string,
  ): Promise<PaginatedResponseDto<UserResponseDto>> {
    const queryBuilder = this.createQueryBuilder('user');
    queryBuilder.andWhere('user.companyId = :companyId', { companyId });

    return this.paginateWithFiltersAndDto(
      queryBuilder,
      query,
      UserResponseDto,
      ['user.name', 'user.email'],
    );
  }

  async findUsersByIds(
    ids: string[],
    companyId: string | null,
  ): Promise<User[]> {
    const queryBuilder = this.signInAllowed().andWhere('user.id IN (:...ids)', {
      ids,
    });

    if (companyId) {
      queryBuilder.andWhere('user.companyId = :companyId', { companyId });
    }

    return queryBuilder.getMany();
  }

  async findUsersByRoles(roles: string[], companyId: string): Promise<User[]> {
    return this.signInAllowed()
      .andWhere('user.role IN (:...roles)', { roles })
      .andWhere('user.companyId = :companyId', { companyId })
      .getMany();
  }

  // Recipients get nothing while they could not sign in: deactivated, or their company suspended.
  private signInAllowed(): SelectQueryBuilder<User> {
    return this.repository
      .createQueryBuilder('user')
      .leftJoin('user.company', 'company')
      .where('user.active = true')
      .andWhere('(user.companyId IS NULL OR company.active = true)');
  }

  async getMaxJobId(companyId: string): Promise<number> {
    const result = await this.repository
      .createQueryBuilder('user')
      .select('MAX(user.jobId)', 'max')
      .where('user.companyId = :companyId', { companyId })
      .getRawOne<{ max: number | null }>();

    return result?.max ?? 0;
  }

  async findUsersByCompanyOrdered(companyId: string): Promise<User[]> {
    return this.repository
      .createQueryBuilder('user')
      .where('user.companyId = :companyId', { companyId })
      .orderBy('user.jobId', 'ASC')
      .getMany();
  }
}
