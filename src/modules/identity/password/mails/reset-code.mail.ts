import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Mailable } from '@nestjs/mail';
import { emailConfig } from '../../../../config/email.config.js';

export interface ResetCodeMailData {
  name: string;
  code: string;
  minutes: number;
  resent: boolean;
}

@Injectable()
export class ResetCodeMail implements Mailable<ResetCodeMailData> {
  private readonly brand: string;

  constructor(configService: ConfigService) {
    this.brand = emailConfig(configService).brand;
  }

  render(data: ResetCodeMailData) {
    return {
      subject: data.resent
        ? 'Reset your password (Resent Code)'
        : 'Reset your password',
      template: 'reset-code',
      context: { brand: this.brand, ...data },
    };
  }
}
