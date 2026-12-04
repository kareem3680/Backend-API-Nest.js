import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  PasswordController,
  UpdatePasswordController,
} from './password.controller.js';
import { PasswordService } from './password.service.js';
import { User } from '../entities/user.entity.js';
import { AuthModule } from '../auth/auth.module.js';

@Module({
  imports: [TypeOrmModule.forFeature([User]), AuthModule],
  controllers: [PasswordController, UpdatePasswordController],
  providers: [PasswordService],
})
export class PasswordModule {}
