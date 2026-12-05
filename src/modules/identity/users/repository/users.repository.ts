import { BadRequestException, Injectable } from '@nestjs/common';
import { t } from '@nestjs/i18n';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, EntityManager } from 'typeorm';
import { User } from '../../entities/user.entity.js';
import { Company } from '../../entities/company.entity.js';
import { BaseRepository } from '../../../../shared/database/base.repository.js';
import { PaginatedResponseDto } from '../../../../common/dto/paginated-response.dto.js';
import { UserResponseDto } from '../dto/user-response.dto.js';

@Injectable()
export class UsersRepository extends BaseRepository<User> {
  constructor(
    @InjectRepository(User)
    repository: Repository<User>,
    private dataSource: DataSource,
  ) {
    super(repository);
  }

  async createUserWithJobId(
    userData: Partial<User>,
    inTransaction?: (manager: EntityManager, user: User) => unknown,
  ): Promise<User> {
    return this.dataSource.transaction(async (manager) => {
      let jobId: number | null = null;

      if (userData.companyId) {
        // Serializes job id allocation per company and blocks adding users to a suspended one.
        const company = await manager.findOne(Company, {
          where: { id: userData.companyId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!company?.active) {
          throw new BadRequestException(t('errors.user.companyUnavailable'));
        }

        const result = await manager
          .createQueryBuilder()
          .select('MAX(user.jobId)', 'max')
          .from(User, 'user')
          .where('user.companyId = :companyId', {
            companyId: userData.companyId,
          })
          .getRawOne<{ max: number | null }>();

        jobId = (result?.max ?? 0) + 1;
      }

      const user = manager.create(User, {
        ...userData,
        jobId,
      });

      const saved = await manager.save(user);
      await inTransaction?.(manager, saved);
      return saved;
    });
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
        fcmTokens: true,
        changedPasswordAt: true,
        jobId: true,
        company: { id: true, active: true },
      },
      relations: { company: true },
    });
  }

  async assignFcmToken(userId: string, token: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      await manager
        .createQueryBuilder()
        .update(User)
        .set({ fcmTokens: () => '(fcm_tokens::jsonb - :token)::json' })
        .where('id != :userId', { userId })
        .andWhere('fcm_tokens::jsonb @> jsonb_build_array(:token::text)')
        .setParameter('token', token)
        .execute();

      const user = await manager.findOne(User, {
        where: { id: userId },
        lock: { mode: 'pessimistic_write' },
      });
      if (user && !user.fcmTokens.includes(token)) {
        await manager.update(User, userId, {
          fcmTokens: [...user.fcmTokens, token],
        });
      }
    });
  }

  async removeFcmTokens(userId: string, tokens: string[]): Promise<void> {
    await this.repository
      .createQueryBuilder()
      .update(User)
      .set({ fcmTokens: () => '(fcm_tokens::jsonb - :tokens::text[])::json' })
      .where('id = :userId', { userId })
      .andWhere('fcm_tokens::jsonb ?| :tokens::text[]')
      .setParameter('tokens', tokens)
      .execute();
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
    const queryBuilder = this.repository
      .createQueryBuilder('user')
      .where('user.id IN (:...ids)', { ids });

    if (companyId) {
      queryBuilder.andWhere('user.companyId = :companyId', { companyId });
    }

    return queryBuilder.getMany();
  }

  async findUsersByRoles(roles: string[], companyId: string): Promise<User[]> {
    return this.repository
      .createQueryBuilder('user')
      .where('user.role IN (:...roles)', { roles })
      .andWhere('user.companyId = :companyId', { companyId })
      .andWhere('user.active = :active', { active: true })
      .getMany();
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
