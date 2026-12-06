import { join } from 'path';
import { Test } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { I18nModule, JsonI18nLoader } from '@nestjs/i18n';
import { Mailer } from '@nestjs/mail';
import { EmailModule } from '../../../../shared/email/email.module.js';
import { ObservabilityModule } from '../../../../shared/observability/observability.module.js';
import { AppMetrics } from '../../../../shared/observability/app-metrics.service.js';
import { ResetCodeMail } from './reset-code.mail.js';

describe('ResetCodeMail', () => {
  let mailer: Mailer;
  const data = { name: 'Ann', code: '123456', minutes: 10, resent: false };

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
      providers: [ResetCodeMail],
    })
      .overrideProvider(AppMetrics)
      .useValue({})
      .compile();
    await moduleRef.init();
    mailer = moduleRef.get(Mailer);
  });

  it('renders in English by default', async () => {
    const mail = await mailer.render(ResetCodeMail, { data });

    expect(mail.subject).toBe('Reset your password');
    expect(mail.html).toContain('<html lang="en">');
    expect(mail.text).toContain('Your reset code is 123456.');
  });

  it('shows the code as its own block and keeps a plain-text fallback', async () => {
    const mail = await mailer.render(ResetCodeMail, { data });

    expect(mail.html).toMatch(
      /<td class="code"[^>]*dir="ltr"[^>]*>123456<\/td>/,
    );
    expect(mail.html).toContain('It expires in 10 minutes.');
    expect(mail.html).toContain('Keep this code private.');
    expect(mail.text).toContain('Keep this code private.');
    expect(mail.text).not.toContain('<');
  });

  it('renders in Arabic, right to left, for the Arabic locale', async () => {
    const mail = await mailer.render(ResetCodeMail, {
      data: { ...data, resent: true },
      locale: 'ar',
    });

    expect(mail.subject).toBe('إعادة تعيين كلمة المرور (رمز جديد)');
    expect(mail.html).toContain('<html lang="ar" dir="rtl">');
    expect(mail.html).toContain('رمز إعادة التعيين الجديد هو');
    expect(mail.text).toContain('123456');
  });
});
