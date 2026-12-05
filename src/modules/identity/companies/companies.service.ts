import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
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

const CREATE_DUPLICATE_MESSAGES: Record<
  string,
  (dto: CreateCompanyDto) => string
> = {
  name: (dto) => `Company with name "${dto.name}" already exists`,
  email: (dto) => `Company with email "${dto.email}" already exists`,
  commercialRegisterNumber: (dto) =>
    `Company with commercial register number "${dto.commercialRegisterNumber}" already exists`,
  taxNumber: (dto) =>
    `Company with tax number "${dto.taxNumber}" already exists`,
};

const UPDATE_DUPLICATE_MESSAGES: Record<string, string> = {
  name: 'Company name already exists',
  email: 'Email already exists',
  commercialRegisterNumber: 'Commercial register number already exists',
  taxNumber: 'Tax number already exists',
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
        `Company with name "${createCompanyDto.name}" already exists`,
      );
    }

    const existingEmail = await this.companiesRepository.findByEmail(
      createCompanyDto.email,
    );
    if (existingEmail) {
      throw new BadRequestException(
        `Company with email "${createCompanyDto.email}" already exists`,
      );
    }

    const existingCommercial =
      await this.companiesRepository.findByCommercialRegisterNumber(
        createCompanyDto.commercialRegisterNumber,
      );
    if (existingCommercial) {
      throw new BadRequestException(
        `Company with commercial register number "${createCompanyDto.commercialRegisterNumber}" already exists`,
      );
    }

    const existingTax = await this.companiesRepository.findByTaxNumber(
      createCompanyDto.taxNumber,
    );
    if (existingTax) {
      throw new BadRequestException(
        `Company with tax number "${createCompanyDto.taxNumber}" already exists`,
      );
    }

    const company = await this.companiesRepository
      .create({ ...createCompanyDto, createdBy: userId })
      .catch((error: unknown) => {
        const message =
          CREATE_DUPLICATE_MESSAGES[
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
      throw new NotFoundException('Company not found');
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
      throw new NotFoundException('Company not found');
    }

    if (updateCompanyDto.name && updateCompanyDto.name !== company.name) {
      const existing = await this.companiesRepository.findByName(
        updateCompanyDto.name,
      );
      if (existing && existing.id !== id) {
        throw new BadRequestException('Company name already exists');
      }
    }

    if (updateCompanyDto.email && updateCompanyDto.email !== company.email) {
      const existing = await this.companiesRepository.findByEmail(
        updateCompanyDto.email,
      );
      if (existing && existing.id !== id) {
        throw new BadRequestException('Email already exists');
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
          'Commercial register number already exists',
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
        throw new BadRequestException('Tax number already exists');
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
        throw message ? new BadRequestException(message) : error;
      });

    if (!updatedCompany) {
      throw new NotFoundException('Company not found');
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
      throw new NotFoundException('Company not found');
    }

    deletedUserIds.forEach((userId) =>
      this.socketGateway.disconnectUser(userId),
    );

    this.logger.info('Company deleted', { id });
  }

  async deactivateCompany(id: string, userId: string): Promise<void> {
    const company = await this.companiesRepository.findOne(id);
    if (!company) {
      throw new NotFoundException('Company not found');
    }

    if (!company.active) {
      throw new BadRequestException('Company already inactive');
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
      throw new NotFoundException('Company not found');
    }

    if (company.active) {
      throw new BadRequestException('Company already active');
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
      throw new NotFoundException('Company not found');
    }

    return this.usersRepository.findAndPaginateUsersByCompany(query, companyId);
  }
}
