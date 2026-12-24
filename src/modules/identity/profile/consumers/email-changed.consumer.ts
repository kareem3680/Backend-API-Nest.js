import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  NewOutboxMessage,
  OnOutboxMessage,
  type OutboxHandlerContext,
} from '@nestjs/outbox';
import { Repository } from 'typeorm';
import { User } from '../../entities/user.entity.js';
import { EmailChangedMail } from '../mails/email-changed.mail.js';
import { EmailSender } from '../../../../shared/email/email-sender.service.js';
import { LoggerService } from '../../../../common/utils/logger.util.js';
import {
  supportedLocaleOr,
  type SupportedLocale,
} from '../../../../i18n/i18n.constants.js';

export const EMAIL_CHANGED = 'profile.email-changed';

export interface EmailChangedPayload {
  userId: string;
  /** The address the account left: no longer in the database once the change commits. */
  previousEmail: string;
  locale: SupportedLocale;
}

export const emailChangedMessage = (
  payload: EmailChangedPayload,
): NewOutboxMessage<EmailChangedPayload> => ({
  topic: EMAIL_CHANGED,
  payload,
});

@Injectable()
export class EmailChangedConsumer {
  private readonly logger = new LoggerService('profile');

  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly emailSender: EmailSender,
  ) {}

  @OnOutboxMessage(EMAIL_CHANGED, { consumer: 'email-changed-email' })
  async send(
    { userId, previousEmail, locale }: EmailChangedPayload,
    { message, signal }: OutboxHandlerContext,
  ): Promise<void> {
    const user = await this.userRepository.findOne({
      where: { id: userId },
      select: { id: true, name: true },
    });
    if (!user) {
      return;
    }

    await this.emailSender.send('email-changed', EmailChangedMail, {
      to: previousEmail,
      data: { name: user.name },
      locale: supportedLocaleOr(locale),
      signal,
      // A redelivery after a lost acknowledgement keeps the same Message-ID.
      idempotencyKey: message.id,
    });

    this.logger.info('Email change notice sent', { userId });
  }
}
