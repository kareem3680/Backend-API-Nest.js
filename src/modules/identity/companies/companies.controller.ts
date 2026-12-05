import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  Req,
  ParseUUIDPipe,
} from '@nestjs/common';
import { t } from '@nestjs/i18n';
import { CompaniesService } from './companies.service.js';
import { CreateCompanyDto } from './dto/create-company.dto.js';
import { UpdateCompanyDto } from './dto/update-company.dto.js';
import { CompanyResponseDto } from './dto/company-response.dto.js';
import { Can } from '@nestjs/authorization';
import { CompanyPolicy } from './policies/company.policy.js';
import { PaginatedResponseDto } from '../../../common/dto/paginated-response.dto.js';
import type { Request } from '../../../common/interfaces/request.interface.js';
import { UserResponseDto } from '../users/dto/user-response.dto.js';

@Controller('companies')
@Can(CompanyPolicy, 'manage')
export class CompaniesController {
  constructor(private companiesService: CompaniesService) {}

  @Post()
  async createCompany(
    @Body() createCompanyDto: CreateCompanyDto,
    @Req() req: Request,
  ): Promise<CompanyResponseDto> {
    return this.companiesService.createCompany(createCompanyDto, req.user!.id);
  }

  @Get()
  async getCompanies(
    @Query() query: Record<string, unknown>,
  ): Promise<PaginatedResponseDto<CompanyResponseDto>> {
    return this.companiesService.getAllCompanies(query);
  }

  @Get(':id')
  async getCompany(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CompanyResponseDto> {
    return this.companiesService.getCompanyById(id);
  }

  @Patch(':id')
  async updateCompany(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateCompanyDto: UpdateCompanyDto,
    @Req() req: Request,
  ): Promise<CompanyResponseDto> {
    return this.companiesService.updateCompany(
      id,
      updateCompanyDto,
      req.user!.id,
    );
  }

  @Delete(':id')
  async deleteCompany(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ status: string; message: string }> {
    await this.companiesService.deleteCompany(id);
    return {
      status: 'success',
      message: t('messages.company.deleted'),
    };
  }

  @Patch('deactivate/:id')
  async deactivateCompany(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ): Promise<{ status: string; message: string }> {
    await this.companiesService.deactivateCompany(id, req.user!.id);
    return {
      status: 'success',
      message: t('messages.company.deactivated'),
    };
  }

  @Patch('activate/:id')
  async activateCompany(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ): Promise<{ status: string; message: string }> {
    await this.companiesService.activateCompany(id, req.user!.id);
    return {
      status: 'success',
      message: t('messages.company.activated'),
    };
  }

  @Get(':companyId/users')
  async getCompanyUsers(
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Query() query: Record<string, unknown>,
  ): Promise<PaginatedResponseDto<UserResponseDto>> {
    return this.companiesService.getCompanyUsers(companyId, query);
  }
}
