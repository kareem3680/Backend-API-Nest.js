import { Injectable } from '@nestjs/common';
import {
  NewOutboxMessage,
  NonRetryableMessageError,
  OnOutboxMessage,
  type OutboxHandlerContext,
} from '@nestjs/outbox';
import { UsersRepository } from '../repository/users.repository.js';
import {
  EmailRejectedError,
  EmailService,
} from '../../../../shared/email/email.service.js';
import { LoggerService } from '../../../../common/utils/logger.util.js';
import { AppMetrics } from '../../../../shared/observability/app-metrics.service.js';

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
    private readonly emailService: EmailService,
    private readonly metrics: AppMetrics,
  ) {}

  // The address is read from the database, so the outbox row holds no personal data.
  @OnOutboxMessage(USER_CREATED, { consumer: 'welcome-email' })
  async send(
    { userId }: UserCreatedPayload,
    { signal }: OutboxHandlerContext,
  ): Promise<void> {
    const user = await this.usersRepository.findOne(userId);
    if (!user?.email) {
      return;
    }

    try {
      await this.emailService.sendEmail({
        email: user.email,
        subject: 'Welcome to Backend API!',
        message:
          'Your account has been successfully created!\nThank you for joining us.',
        signal,
      });
    } catch (error) {
      const rejected = error instanceof EmailRejectedError;
      this.metrics.welcomeEmail(rejected ? 'rejected' : 'failed');
      if (rejected) {
        throw new NonRetryableMessageError(error.message, { cause: error });
      }
      throw error;
    }

    this.metrics.welcomeEmail('sent');
    this.logger.info('Welcome email sent', { userId });
  }
}
