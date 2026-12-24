import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { VerificationService } from './verification.service.js';
import { VerificationCode } from '../entities/verification-code.entity.js';
import { VerificationRequest } from '../entities/verification-request.entity.js';

@Module({
  imports: [TypeOrmModule.forFeature([VerificationCode, VerificationRequest])],
  providers: [VerificationService],
  exports: [VerificationService],
})
export class VerificationModule {}
