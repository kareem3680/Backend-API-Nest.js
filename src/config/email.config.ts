import { ConfigService } from '@nestjs/config';

export const MAIL_TRANSPORTS = ['smtp', 'log'] as const;
export type MailTransportName = (typeof MAIL_TRANSPORTS)[number];

export interface EmailConfig {
  transport: MailTransportName;
  smtpUrl: string;
  from: string;
  brand: string;
}

export const emailConfig = (configService: ConfigService): EmailConfig => {
  const production = configService.get<string>('NODE_ENV') === 'production';
  const transport = configService.get<string>(
    'MAIL_TRANSPORT',
    production ? 'smtp' : 'log',
  );
  if (!MAIL_TRANSPORTS.includes(transport as MailTransportName)) {
    throw new Error(
      `MAIL_TRANSPORT must be one of: ${MAIL_TRANSPORTS.join(', ')}`,
    );
  }
  // The log transport writes recipients to the logs and delivers nothing.
  if (production && transport !== 'smtp') {
    throw new Error('MAIL_TRANSPORT must be smtp in production');
  }

  const smtpUrl = configService.get<string>('SMTP_URL', '');
  if (transport === 'smtp' && !smtpUrl) {
    throw new Error('SMTP_URL is required when MAIL_TRANSPORT is smtp');
  }

  const from = configService.get<string>('MAIL_FROM', '');
  if (production && !from) {
    throw new Error('MAIL_FROM is required in production');
  }

  return {
    transport: transport as MailTransportName,
    smtpUrl,
    from: from || 'noreply@example.com',
    brand: configService.get<string>('MAIL_BRAND_NAME', 'Backend API'),
  };
};
