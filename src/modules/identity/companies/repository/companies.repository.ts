import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Company } from '../../entities/company.entity.js';
import { User } from '../../entities/user.entity.js';
import { RefreshToken } from '../../entities/refresh-token.entity.js';
import { Notification } from '../../../notifications/entities/notification.entity.js';
import { BaseRepository } from '../../../../shared/database/base.repository.js';
import { PaginatedResponseDto } from '../../../../common/dto/paginated-response.dto.js';
import { CompanyResponseDto } from '../dto/company-response.dto.js';

@Injectable()
export class CompaniesRepository extends BaseRepository<Company> {
  constructor(
    @InjectRepository(Company)
    repository: Repository<Company>,
  ) {
    super(repository);
  }

  /** Deletes the company with its users and notifications; returns the removed user ids, or null if absent. */
  async deleteWithDependents(id: string): Promise<string[] | null> {
    return this.repository.manager.transaction(async (manager) => {
      const company = await manager.findOne(Company, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!company) {
        return null;
      }

      const users = await manager.find(User, {
        where: { companyId: id },
        select: { id: true },
      });
      if (users.length > 0) {
        await manager.delete(RefreshToken, {
          userId: In(users.map((user) => user.id)),
        });
      }
      await manager.delete(Notification, { companyId: id });
      await manager.delete(User, { companyId: id });
      await manager.delete(Company, { id });

      return users.map((user) => user.id);
    });
  }

  async findByName(name: string): Promise<Company | null> {
    return this.repository.findOne({ where: { name } });
  }

  async findByEmail(email: string): Promise<Company | null> {
    return this.repository.findOne({ where: { email } });
  }

  async findByCommercialRegisterNumber(
    number: string,
  ): Promise<Company | null> {
    return this.repository.findOne({
      where: { commercialRegisterNumber: number },
    });
  }

  async findByTaxNumber(number: string): Promise<Company | null> {
    return this.repository.findOne({ where: { taxNumber: number } });
  }

  async countCompanies(): Promise<number> {
    return this.repository.count();
  }

  async countActive(): Promise<number> {
    return this.repository.count({ where: { active: true } });
  }

  async countInactive(): Promise<number> {
    return this.repository.count({ where: { active: false } });
  }

  async findAndPaginateCompanies(
    query: Record<string, unknown>,
  ): Promise<PaginatedResponseDto<CompanyResponseDto>> {
    const queryBuilder = this.createQueryBuilder('company');

    return this.paginateWithFiltersAndDto(
      queryBuilder,
      query,
      CompanyResponseDto,
      ['company.name', 'company.email'],
    );
  }
}
