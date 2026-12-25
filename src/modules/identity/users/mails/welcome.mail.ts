import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { I18nService } from '@nestjs/i18n';
import type { Mailable, MailRenderContext } from '@nestjs/mail';
import { emailConfig } from '../../../../config/email.config.js';

export interface WelcomeMailData {
  name: string;
}

@Injectable()
export class WelcomeMail implements Mailable<WelcomeMailData> {
  private readonly brand: string;

  constructor(
    configService: ConfigService,
    private readonly i18n: I18nService,
  ) {
    this.brand = emailConfig(configService).brand;
  }

  render({ name }: WelcomeMailData, { locale }: MailRenderContext) {
    return {
      subject: this.i18n.t('mail.welcome.subject', {
        locale,
        args: { brand: this.brand },
      }),
      template: 'welcome',
      context: { brand: this.brand, name },
    };
  }
}
