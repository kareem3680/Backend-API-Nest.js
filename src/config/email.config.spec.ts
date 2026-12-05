import { ConfigService } from '@nestjs/config';
import { emailConfig } from './email.config.js';

const configFrom = (values: Record<string, string>) =>
  emailConfig(new ConfigService(values));

describe('emailConfig', () => {
  it('only logs mail outside production by default', () => {
    expect(configFrom({ NODE_ENV: 'development' })).toEqual({
      transport: 'log',
      smtpUrl: '',
      from: 'noreply@example.com',
      brand: 'Backend API',
    });
  });

  it('sends over SMTP in production', () => {
    expect(
      configFrom({
        NODE_ENV: 'production',
        SMTP_URL: 'smtps://user:pass@smtp.example.com:465',
        MAIL_FROM: 'hello@example.com',
      }),
    ).toMatchObject({ transport: 'smtp', from: 'hello@example.com' });
  });

  it('refuses the log transport in production', () => {
    expect(() =>
      configFrom({
        NODE_ENV: 'production',
        MAIL_TRANSPORT: 'log',
        MAIL_FROM: 'hello@example.com',
      }),
    ).toThrow('MAIL_TRANSPORT must be smtp in production');
  });

  it('requires an SMTP URL and, in production, a sender', () => {
    expect(() => configFrom({ MAIL_TRANSPORT: 'smtp' })).toThrow('SMTP_URL');
    expect(() =>
      configFrom({ NODE_ENV: 'production', SMTP_URL: 'smtp://localhost' }),
    ).toThrow('MAIL_FROM');
  });

  it('refuses an unknown transport', () => {
    expect(() => configFrom({ MAIL_TRANSPORT: 'brevo' })).toThrow(
      'MAIL_TRANSPORT must be one of: smtp, log',
    );
  });
});
