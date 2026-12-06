import { Test } from '@nestjs/testing';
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

    expect(mail.html).toContain('<html lang="en">');
    expect(mail.html).toContain('Hello &lt;b&gt;Ann&lt;/b&gt;,');
    expect(mail.html).toContain('Your account has been successfully created!');
    expect(mail.text).toContain('Your account has been successfully created!');
    expect(mail.text).toContain('Contact your administrator');
  });
});
