import { join } from 'path';
import { Global, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import {
  FileTemplateEngine,
  LogMailTransport,
  MailModule,
  SmtpTransport,
} from '@nestjs/mail';
import { emailConfig } from '../../config/email.config.js';
import { EmailSender } from './email-sender.service.js';

@Global()
@Module({
  imports: [
    MailModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const config = emailConfig(configService);
        return {
          transport:
            config.transport === 'smtp'
              ? new SmtpTransport({ url: config.smtpUrl, pool: true })
              : new LogMailTransport({ body: false }),
          templates: new FileTemplateEngine({
            dir: join(import.meta.dirname, 'templates'),
            layout: 'layout',
          }),
          from: { name: config.brand, address: config.from },
          // Mails are sent from outbox consumers, whose backoff is the only retry layer.
          retry: false,
        };
      },
    }),
  ],
  providers: [EmailSender],
  exports: [EmailSender],
})
export class EmailModule {}
