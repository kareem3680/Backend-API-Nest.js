import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CompaniesController } from './companies.controller.js';
import { CompaniesService } from './companies.service.js';
import { CompaniesRepository } from './repository/companies.repository.js';
import { UsersRepository } from '../users/repository/users.repository.js';
import { Company } from '../entities/company.entity.js';
import { User } from '../entities/user.entity.js';
import { UserFcmToken } from '../entities/user-fcm-token.entity.js';
import { CompanyPolicy } from './policies/company.policy.js';

@Module({
  imports: [TypeOrmModule.forFeature([Company, User, UserFcmToken])],
  controllers: [CompaniesController],
  providers: [
    CompaniesService,
    CompaniesRepository,
    UsersRepository,
    CompanyPolicy,
  ],
  exports: [CompaniesService, CompaniesRepository],
})
export class CompaniesModule {}
