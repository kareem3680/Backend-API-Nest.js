import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';
import { UsersRepository } from './repository/users.repository.js';
import { User } from '../entities/user.entity.js';
import { Company } from '../entities/company.entity.js';
import { UserManagementPolicy } from './policies/user-management.policy.js';

@Module({
  imports: [TypeOrmModule.forFeature([User, Company])],
  controllers: [UsersController],
  providers: [UsersService, UsersRepository, UserManagementPolicy],
  exports: [UsersService, UsersRepository],
})
export class UsersModule {}
