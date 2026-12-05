import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  PasswordController,
  UpdatePasswordController,
} from './password.controller.js';
import { PasswordService } from './password.service.js';
import { ResetCodeEmailConsumer } from './consumers/reset-code-email.consumer.js';
import { ResetCodeMail } from './mails/reset-code.mail.js';
import { User } from '../entities/user.entity.js';
import { PasswordResetCode } from '../entities/password-reset-code.entity.js';
import { PasswordResetRequest } from '../entities/password-reset-request.entity.js';
import { AuthModule } from '../auth/auth.module.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([User, PasswordResetCode, PasswordResetRequest]),
    AuthModule,
  ],
  controllers: [PasswordController, UpdatePasswordController],
  providers: [PasswordService, ResetCodeEmailConsumer, ResetCodeMail],
})
export class PasswordModule {}
