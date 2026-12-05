import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { t } from '@nestjs/i18n';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { plainToInstance } from 'class-transformer';
import { TokenService } from '@nestjs/authentication';
import { CompaniesRepository } from './repository/companies.repository.js';
import { UsersRepository } from '../users/repository/users.repository.js';
import { CreateCompanyDto } from './dto/create-company.dto.js';
import { UpdateCompanyDto } from './dto/update-company.dto.js';
import { CompanyResponseDto } from './dto/company-response.dto.js';
import { LoggerService } from '../../../common/utils/logger.util.js';
import { User } from '../entities/user.entity.js';
import { PaginatedResponseDto } from '../../../common/dto/paginated-response.dto.js';
import { UserResponseDto } from '../users/dto/user-response.dto.js';
import { SocketGateway } from '../../../shared/socket/socket.gateway.js';

const COMPANY_TAKEN_MESSAGES: Record<
  string,
  (dto: CreateCompanyDto) => string
> = {
  name: (dto) => t('errors.company.nameTaken', { args: { value: dto.name } }),
  email: (dto) =>
    t('errors.company.emailTaken', { args: { value: dto.email } }),
  commercialRegisterNumber: (dto) =>
    t('errors.company.commercialRegisterNumberTaken', {
      args: { value: dto.commercialRegisterNumber },
    }),
  taxNumber: (dto) =>
    t('errors.company.taxNumberTaken', { args: { value: dto.taxNumber } }),
};

const UPDATE_DUPLICATE_MESSAGES: Record<string, () => string> = {
  name: () => t('errors.company.nameExists'),
  email: () => t('errors.company.emailExists'),
  commercialRegisterNumber: () =>
    t('errors.company.commercialRegisterNumberExists'),
  taxNumber: () => t('errors.company.taxNumberExists'),
};

@Injectable()
export class CompaniesService {
  private readonly logger = new LoggerService('company');

  constructor(
    private companiesRepository: CompaniesRepository,
    private usersRepository: UsersRepository,
    @InjectRepository(User)
    private userRepository: Repository<User>,
    private socketGateway: SocketGateway,
    private tokenService: TokenService,
  ) {}

  async createCompany(
    createCompanyDto: CreateCompanyDto,
    userId: string,
  ): Promise<CompanyResponseDto> {
    const existingName = await this.companiesRepository.findByName(
      createCompanyDto.name,
    );
    if (existingName) {
      throw new BadRequestException(
        COMPANY_TAKEN_MESSAGES.name(createCompanyDto),
      );
    }

    const existingEmail = await this.companiesRepository.findByEmail(
      createCompanyDto.email,
    );
    if (existingEmail) {
      throw new BadRequestException(
        COMPANY_TAKEN_MESSAGES.email(createCompanyDto),
      );
    }

    const existingCommercial =
      await this.companiesRepository.findByCommercialRegisterNumber(
        createCompanyDto.commercialRegisterNumber,
      );
    if (existingCommercial) {
      throw new BadRequestException(
        COMPANY_TAKEN_MESSAGES.commercialRegisterNumber(createCompanyDto),
      );
    }

    const existingTax = await this.companiesRepository.findByTaxNumber(
      createCompanyDto.taxNumber,
    );
    if (existingTax) {
      throw new BadRequestException(
        COMPANY_TAKEN_MESSAGES.taxNumber(createCompanyDto),
      );
    }

    const company = await this.companiesRepository
      .create({ ...createCompanyDto, createdBy: userId })
      .catch((error: unknown) => {
        const message =
          COMPANY_TAKEN_MESSAGES[
            this.companiesRepository.violatedUniqueProperty(error) ?? ''
          ];
        throw message
          ? new BadRequestException(message(createCompanyDto))
          : error;
      });

    this.logger.info('Company created', { companyId: company.id });

    return plainToInstance(CompanyResponseDto, company, {
      excludeExtraneousValues: true,
    });
  }

  async getAllCompanies(
    query: Record<string, unknown>,
  ): Promise<PaginatedResponseDto<CompanyResponseDto>> {
    return this.companiesRepository.findAndPaginateCompanies(query);
  }

  async getCompanyById(id: string): Promise<CompanyResponseDto> {
    const company = await this.companiesRepository.findOne(id);
    if (!company) {
      throw new NotFoundException(t('errors.company.notFound'));
    }

    this.logger.info('Fetched company', { id });

    return plainToInstance(CompanyResponseDto, company, {
      excludeExtraneousValues: true,
    });
  }

  async updateCompany(
    id: string,
    updateCompanyDto: UpdateCompanyDto,
    userId: string,
  ): Promise<CompanyResponseDto> {
    const company = await this.companiesRepository.findOne(id);
    if (!company) {
      throw new NotFoundException(t('errors.company.notFound'));
    }

    if (updateCompanyDto.name && updateCompanyDto.name !== company.name) {
      const existing = await this.companiesRepository.findByName(
        updateCompanyDto.name,
      );
      if (existing && existing.id !== id) {
        throw new BadRequestException(t('errors.company.nameExists'));
      }
    }

    if (updateCompanyDto.email && updateCompanyDto.email !== company.email) {
      const existing = await this.companiesRepository.findByEmail(
        updateCompanyDto.email,
      );
      if (existing && existing.id !== id) {
        throw new BadRequestException(t('errors.company.emailExists'));
      }
    }

    if (
      updateCompanyDto.commercialRegisterNumber &&
      updateCompanyDto.commercialRegisterNumber !==
        company.commercialRegisterNumber
    ) {
      const existing =
        await this.companiesRepository.findByCommercialRegisterNumber(
          updateCompanyDto.commercialRegisterNumber,
        );
      if (existing && existing.id !== id) {
        throw new BadRequestException(
          t('errors.company.commercialRegisterNumberExists'),
        );
      }
    }

    if (
      updateCompanyDto.taxNumber &&
      updateCompanyDto.taxNumber !== company.taxNumber
    ) {
      const existing = await this.companiesRepository.findByTaxNumber(
        updateCompanyDto.taxNumber,
      );
      if (existing && existing.id !== id) {
        throw new BadRequestException(t('errors.company.taxNumberExists'));
      }
    }

    const updateData = { ...updateCompanyDto, updatedBy: userId };
    const updatedCompany = await this.companiesRepository
      .update(id, updateData)
      .catch((error: unknown) => {
        const message =
          UPDATE_DUPLICATE_MESSAGES[
            this.companiesRepository.violatedUniqueProperty(error) ?? ''
          ];
        throw message ? new BadRequestException(message()) : error;
      });

    if (!updatedCompany) {
      throw new NotFoundException(t('errors.company.notFound'));
    }

    this.logger.info('Company updated', { id });

    return plainToInstance(CompanyResponseDto, updatedCompany, {
      excludeExtraneousValues: true,
    });
  }

  async deleteCompany(id: string): Promise<void> {
    const deletedUserIds =
      await this.companiesRepository.deleteWithDependents(id);
    if (!deletedUserIds) {
      throw new NotFoundException(t('errors.company.notFound'));
    }

    deletedUserIds.forEach((userId) =>
      this.socketGateway.disconnectUser(userId),
    );

    this.logger.info('Company deleted', { id });
  }

  async deactivateCompany(id: string, userId: string): Promise<void> {
    const company = await this.companiesRepository.findOne(id);
    if (!company) {
      throw new NotFoundException(t('errors.company.notFound'));
    }

    if (!company.active) {
      throw new BadRequestException(t('errors.company.alreadyInactive'));
    }

    await this.companiesRepository.update(id, {
      active: false,
      updatedBy: userId,
      legalState: 'suspended',
    });

    const companyUsers = await this.userRepository.find({
      where: { companyId: id },
      select: { id: true },
    });
    for (const user of companyUsers) {
      await this.tokenService.revokeAll(user.id);
      this.socketGateway.disconnectUser(user.id);
    }

    this.logger.info('Company deactivated', { id });
  }

  async activateCompany(id: string, userId: string): Promise<void> {
    const company = await this.companiesRepository.findOne(id);
    if (!company) {
      throw new NotFoundException(t('errors.company.notFound'));
    }

    if (company.active) {
      throw new BadRequestException(t('errors.company.alreadyActive'));
    }

    await this.companiesRepository.update(id, {
      active: true,
      updatedBy: userId,
      legalState: 'active',
    });

    this.logger.info('Company activated', { id });
  }

  async getCompanyUsers(
    companyId: string,
    query: Record<string, unknown>,
  ): Promise<PaginatedResponseDto<UserResponseDto>> {
    const company = await this.companiesRepository.findOne(companyId);
    if (!company) {
      throw new NotFoundException(t('errors.company.notFound'));
    }

    return this.usersRepository.findAndPaginateUsersByCompany(query, companyId);
  }
}
