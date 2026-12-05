import { Injectable, type Type } from '@nestjs/common';
import {
  Mailer,
  MailError,
  type Mailable,
  type MailableSendOptions,
} from '@nestjs/mail';
import { NonRetryableMessageError } from '@nestjs/outbox';
import {
  AppMetrics,
  type EmailKind,
} from '../observability/app-metrics.service.js';

/** Sends a mail from an outbox consumer: a permanent failure dead-letters the message. */
@Injectable()
export class EmailSender {
  constructor(
    private readonly mailer: Mailer,
    private readonly metrics: AppMetrics,
  ) {}

  async send<M extends Mailable<any>>(
    kind: EmailKind,
    mail: Type<M>,
    options: MailableSendOptions<Parameters<M['render']>[0]>,
  ): Promise<void> {
    try {
      await this.mailer.send(mail, options);
    } catch (error) {
      const permanent = error instanceof MailError && error.permanent;
      this.metrics.emails(kind, permanent ? 'rejected' : 'failed');
      // Server replies can quote the recipient address, and the outbox stores the error message.
      const summary = `Email ${permanent ? 'rejected' : 'not sent'}: ${(error as Error).name}${
        error instanceof MailError && error.code ? ` ${error.code}` : ''
      }`;
      if (permanent) {
        throw new NonRetryableMessageError(summary);
      }
      throw new Error(summary);
    }
    this.metrics.emails(kind, 'sent');
  }
}
