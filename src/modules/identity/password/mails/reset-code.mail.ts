import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { I18nService } from '@nestjs/i18n';
import type { Mailable, MailRenderContext } from '@nestjs/mail';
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

  constructor(
    configService: ConfigService,
    private readonly i18n: I18nService,
  ) {
    this.brand = emailConfig(configService).brand;
  }

  render(data: ResetCodeMailData, { locale }: MailRenderContext) {
    return {
      subject: this.i18n.t(
        data.resent ? 'mail.resetCode.subjectResent' : 'mail.resetCode.subject',
        { locale },
      ),
      template: 'reset-code',
      context: { brand: this.brand, ...data },
    };
  }
}
