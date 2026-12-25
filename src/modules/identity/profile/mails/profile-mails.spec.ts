import { join } from 'path';
import { Test } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { I18nModule, JsonI18nLoader } from '@nestjs/i18n';
import { Mailer } from '@nestjs/mail';
import { EmailModule } from '../../../../shared/email/email.module.js';
import { ObservabilityModule } from '../../../../shared/observability/observability.module.js';
import { AppMetrics } from '../../../../shared/observability/app-metrics.service.js';
import { EmailChangeCodeMail } from './email-change-code.mail.js';
import { EmailChangedMail } from './email-changed.mail.js';

describe('Email change mails', () => {
  let mailer: Mailer;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        I18nModule.forRoot({
          loader: new JsonI18nLoader({
            path: join(import.meta.dirname, '../../../../i18n'),
          }),
        }),
        ObservabilityModule,
        EmailModule,
      ],
      providers: [EmailChangeCodeMail, EmailChangedMail],
    })
      .overrideProvider(AppMetrics)
      .useValue({})
      .compile();
    await moduleRef.init();
    mailer = moduleRef.get(Mailer);
  });

  describe('EmailChangeCodeMail', () => {
    const data = { name: '<b>Ann</b>', code: '123456', minutes: 10 };

    it('renders in English by default', async () => {
      const mail = await mailer.render(EmailChangeCodeMail, { data });

      expect(mail.subject).toBe('Confirm your new email address');
      expect(mail.html).toContain('<html lang="en">');
      expect(mail.text).toContain('123456');
    });

    it('renders in Arabic, right to left, with the code left to right', async () => {
      const mail = await mailer.render(EmailChangeCodeMail, {
        data,
        locale: 'ar',
      });

      expect(mail.subject).toBe('تأكيد بريدك الإلكتروني الجديد');
      expect(mail.html).toContain('<html lang="ar" dir="rtl">');
      expect(mail.html).toContain('مرحبًا &lt;b&gt;Ann&lt;/b&gt;،');
      expect(mail.html).toMatch(
        /<td class="code"[^>]*dir="ltr"[^>]*>123456<\/td>/,
      );
      expect(mail.html).toContain('تنتهي صلاحيته خلال 10 دقائق.');
      expect(mail.html).toContain('احتفظ بهذا الرمز لنفسك.');
      expect(mail.html).not.toMatch(/\{\{|\}\}/);
      expect(mail.text).toContain('رمز التحقق هو 123456.');
      expect(mail.text).toContain('Backend API');
      expect(mail.text).not.toMatch(/\{\{|\}\}|<html|<td/);
    });
  });

  describe('EmailChangedMail', () => {
    it('renders in English by default', async () => {
      const mail = await mailer.render(EmailChangedMail, {
        data: { name: 'Ann' },
      });

      expect(mail.subject).toBe('Your email address was changed');
      expect(mail.html).toContain('<html lang="en">');
    });

    it('renders in Arabic, right to left', async () => {
      const mail = await mailer.render(EmailChangedMail, {
        data: { name: 'Ann' },
        locale: 'ar',
      });

      expect(mail.subject).toBe('تم تغيير بريدك الإلكتروني');
      expect(mail.html).toContain('<html lang="ar" dir="rtl">');
      expect(mail.html).toContain('مرحبًا Ann،');
      expect(mail.html).toContain('تم تغيير البريد الإلكتروني لحسابك.');
      expect(mail.html).toContain('تواصل مع المسؤول فورًا.');
      expect(mail.html).not.toMatch(/\{\{|\}\}/);
      expect(mail.text).toContain('لم تقم بهذا التغيير؟');
      expect(mail.text).toContain('Backend API');
      expect(mail.text).not.toMatch(/\{\{|\}\}|</);
    });
  });
});
