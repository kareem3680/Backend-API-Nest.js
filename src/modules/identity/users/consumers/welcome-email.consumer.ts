import { Injectable } from '@nestjs/common';
import {
  NewOutboxMessage,
  OnOutboxMessage,
  type OutboxHandlerContext,
} from '@nestjs/outbox';
import { UsersRepository } from '../repository/users.repository.js';
import { EmailSender } from '../../../../shared/email/email-sender.service.js';
import { LoggerService } from '../../../../common/utils/logger.util.js';
import { WelcomeMail } from '../mails/welcome.mail.js';
import {
  supportedLocaleOr,
  type SupportedLocale,
} from '../../../../i18n/i18n.constants.js';

export const USER_CREATED = 'user.created';

export interface UserCreatedPayload {
  userId: string;
  /** The language of the request that created the user; older messages have none. */
  locale?: SupportedLocale;
}

export const userCreatedMessage = (
  userId: string,
  locale: string | undefined,
): NewOutboxMessage<UserCreatedPayload> => ({
  topic: USER_CREATED,
  payload: { userId, locale: supportedLocaleOr(locale) },
});

@Injectable()
export class WelcomeEmailConsumer {
  private readonly logger = new LoggerService('users');

  constructor(
    private readonly usersRepository: UsersRepository,
    private readonly emailSender: EmailSender,
  ) {}

  // The address is read from the database, so the outbox row holds no personal data.
  @OnOutboxMessage(USER_CREATED, { consumer: 'welcome-email' })
  async send(
    { userId, locale }: UserCreatedPayload,
    { message, signal }: OutboxHandlerContext,
  ): Promise<void> {
    const user = await this.usersRepository.findOne(userId);
    if (!user?.email) {
      return;
    }

    await this.emailSender.send('welcome', WelcomeMail, {
      to: user.email,
      data: { name: user.name },
      locale: supportedLocaleOr(locale),
      signal,
      // A redelivery after a lost acknowledgement keeps the same Message-ID.
      idempotencyKey: message.id,
    });

    this.logger.info('Welcome email sent', { userId });
  }
}
