import { join } from 'path';
import { Test } from '@nestjs/testing';
import { I18nModule, JsonI18nLoader } from '@nestjs/i18n';
import { ConfigModule } from '@nestjs/config';
import { Mailer } from '@nestjs/mail';
import { EmailModule } from '../../../../shared/email/email.module.js';
import { ObservabilityModule } from '../../../../shared/observability/observability.module.js';
import { AppMetrics } from '../../../../shared/observability/app-metrics.service.js';
import { WelcomeMail } from './welcome.mail.js';

describe('WelcomeMail', () => {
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
      providers: [WelcomeMail],
    })
      .overrideProvider(AppMetrics)
      .useValue({})
      .compile();
    await moduleRef.init();
    mailer = moduleRef.get(Mailer);
  });

  it('renders the HTML layout and a plain-text fallback', async () => {
    const mail = await mailer.render(WelcomeMail, {
      data: { name: '<b>Ann</b>' },
    });

    expect(mail.subject).toBe('Welcome to Backend API!');
    expect(mail.html).toContain('<html lang="en">');
    expect(mail.html).toContain('Hello &lt;b&gt;Ann&lt;/b&gt;,');
    expect(mail.html).toContain('Your account has been successfully created!');
    expect(mail.text).toContain('Your account has been successfully created!');
    expect(mail.text).toContain('Contact your administrator');
  });

  it('renders in Arabic, right to left, for the Arabic locale', async () => {
    const mail = await mailer.render(WelcomeMail, {
      data: { name: 'Ann' },
      locale: 'ar',
    });

    expect(mail.subject).toBe('مرحبًا بك في Backend API!');
    expect(mail.html).toContain('<html lang="ar" dir="rtl">');
    expect(mail.html).toContain('تم إنشاء حسابك بنجاح!');
    expect(mail.text).toContain('مرحبًا Ann،');
    expect(mail.text).toContain('تواصل مع المسؤول');
    expect(mail.text).not.toContain('<');
  });
});
