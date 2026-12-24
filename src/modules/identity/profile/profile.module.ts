import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProfileController } from './profile.controller.js';
import { ProfileService } from './profile.service.js';
import { EmailChangeCodeConsumer } from './consumers/email-change-code.consumer.js';
import { EmailChangedConsumer } from './consumers/email-changed.consumer.js';
import { EmailChangeCodeMail } from './mails/email-change-code.mail.js';
import { EmailChangedMail } from './mails/email-changed.mail.js';
import { User } from '../entities/user.entity.js';
import { AuthModule } from '../auth/auth.module.js';
import { VerificationModule } from '../verification/verification.module.js';

@Module({
  imports: [TypeOrmModule.forFeature([User]), AuthModule, VerificationModule],
  controllers: [ProfileController],
  providers: [
    ProfileService,
    EmailChangeCodeConsumer,
    EmailChangedConsumer,
    EmailChangeCodeMail,
    EmailChangedMail,
  ],
})
export class ProfileModule {}
