import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { I18nService } from '@nestjs/i18n';
import type { Mailable, MailRenderContext } from '@nestjs/mail';
import { emailConfig } from '../../../../config/email.config.js';

export interface EmailChangedMailData {
  name: string;
}

@Injectable()
export class EmailChangedMail implements Mailable<EmailChangedMailData> {
  private readonly brand: string;

  constructor(
    configService: ConfigService,
    private readonly i18n: I18nService,
  ) {
    this.brand = emailConfig(configService).brand;
  }

  render(data: EmailChangedMailData, { locale }: MailRenderContext) {
    return {
      subject: this.i18n.t('mail.emailChanged.subject', { locale }),
      template: 'email-changed',
      context: { brand: this.brand, ...data },
    };
  }
}
