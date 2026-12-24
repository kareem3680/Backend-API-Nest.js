import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { I18nService } from '@nestjs/i18n';
import type { Mailable, MailRenderContext } from '@nestjs/mail';
import { emailConfig } from '../../../../config/email.config.js';

export interface EmailChangeCodeMailData {
  name: string;
  code: string;
  minutes: number;
}

@Injectable()
export class EmailChangeCodeMail implements Mailable<EmailChangeCodeMailData> {
  private readonly brand: string;

  constructor(
    configService: ConfigService,
    private readonly i18n: I18nService,
  ) {
    this.brand = emailConfig(configService).brand;
  }

  render(data: EmailChangeCodeMailData, { locale }: MailRenderContext) {
    return {
      subject: this.i18n.t('mail.emailChangeCode.subject', { locale }),
      template: 'email-change-code',
      context: { brand: this.brand, ...data },
    };
  }
}
