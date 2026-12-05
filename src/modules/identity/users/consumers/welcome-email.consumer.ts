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

export const USER_CREATED = 'user.created';

export interface UserCreatedPayload {
  userId: string;
}

export const userCreatedMessage = (
  userId: string,
): NewOutboxMessage<UserCreatedPayload> => ({
  topic: USER_CREATED,
  payload: { userId },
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
    { userId }: UserCreatedPayload,
    { message, signal }: OutboxHandlerContext,
  ): Promise<void> {
    const user = await this.usersRepository.findOne(userId);
    if (!user?.email) {
      return;
    }

    await this.emailSender.send('welcome', WelcomeMail, {
      to: user.email,
      data: { name: user.name },
      signal,
      // A redelivery after a lost acknowledgement keeps the same Message-ID.
      idempotencyKey: message.id,
    });

    this.logger.info('Welcome email sent', { userId });
  }
}
