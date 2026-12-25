import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  Query,
  Req,
  ParseUUIDPipe,
} from '@nestjs/common';
import { CurrentLocale, t } from '@nestjs/i18n';
import { UsersService, UserManagementRequester } from './users.service.js';
import { CreateUserDto } from './dto/create-user.dto.js';
import { UpdateUserDto } from './dto/update-user.dto.js';
import { UserResponseDto } from './dto/user-response.dto.js';
import { Can } from '@nestjs/authorization';
import { UserManagementPolicy } from './policies/user-management.policy.js';
import { companyContextOf } from '../../../common/utils/company-context.util.js';
import { PaginatedResponseDto } from '../../../common/dto/paginated-response.dto.js';
import type { Request } from '../../../common/interfaces/request.interface.js';

@Controller('admin-dashboard')
@Can(UserManagementPolicy, 'access')
export class UsersController {
  constructor(private usersService: UsersService) {}

  @Get()
  async getUsers(
    @Req() req: Request,
    @Query() query: Record<string, unknown>,
  ): Promise<PaginatedResponseDto<UserResponseDto>> {
    return this.usersService.getUsers(
      req.user!.role,
      companyContextOf(req.user!),
      query,
    );
  }

  @Post()
  async createUser(
    @Req() req: Request,
    @Body() createUserDto: CreateUserDto,
    @CurrentLocale() locale: string,
  ): Promise<UserResponseDto> {
    return this.usersService.createUser(
      req.user!.role,
      companyContextOf(req.user!),
      createUserDto,
      locale,
    );
  }

  @Get(':id')
  async getUser(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ): Promise<UserResponseDto> {
    return this.usersService.getUser(
      id,
      req.user!.role,
      companyContextOf(req.user!),
    );
  }

  @Patch(':id')
  async updateUser(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateUserDto: UpdateUserDto,
    @Req() req: Request,
  ): Promise<UserResponseDto> {
    return this.usersService.updateUserRole(
      id,
      updateUserDto,
      this.toRequester(req),
    );
  }

  @Patch('deactivate/:id')
  async deactivateUser(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ): Promise<{ message: string }> {
    await this.usersService.deactivateUser(id, this.toRequester(req));
    return { message: t('messages.user.deactivated') };
  }

  @Patch('activate/:id')
  async activateUser(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ): Promise<{ message: string }> {
    await this.usersService.activateUser(id, this.toRequester(req));
    return { message: t('messages.user.activated') };
  }

  private toRequester(req: Request): UserManagementRequester {
    return {
      id: req.user!.id,
      role: req.user!.role,
      companyId: companyContextOf(req.user!),
    };
  }
}
