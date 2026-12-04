import {
  NonRetryableMessageError,
  type OutboxHandlerContext,
} from '@nestjs/outbox';
import { WelcomeEmailConsumer } from './welcome-email.consumer.js';
import { UsersRepository } from '../repository/users.repository.js';
import {
  EmailRejectedError,
  EmailService,
} from '../../../../shared/email/email.service.js';
import { AppMetrics } from '../../../../shared/observability/app-metrics.service.js';

describe('WelcomeEmailConsumer', () => {
  const signal = new AbortController().signal;
  const context = { signal } as OutboxHandlerContext;
  let usersRepository: { findOne: ReturnType<typeof vi.fn> };
  let emailService: { sendEmail: ReturnType<typeof vi.fn> };
  let metrics: { welcomeEmail: ReturnType<typeof vi.fn> };
  let consumer: WelcomeEmailConsumer;

  beforeEach(() => {
    usersRepository = {
      findOne: vi.fn().mockResolvedValue({ id: 'u1', email: 'a@example.com' }),
    };
    emailService = { sendEmail: vi.fn().mockResolvedValue(true) };
    metrics = { welcomeEmail: vi.fn() };
    consumer = new WelcomeEmailConsumer(
      usersRepository as unknown as UsersRepository,
      emailService as unknown as EmailService,
      metrics as unknown as AppMetrics,
    );
  });

  it('sends to the address stored for the user, with the delivery signal', async () => {
    await consumer.send({ userId: 'u1' }, context);

    expect(emailService.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'a@example.com', signal }),
    );
    expect(metrics.welcomeEmail).toHaveBeenCalledWith('sent');
  });

  it('skips a user that no longer exists', async () => {
    usersRepository.findOne.mockResolvedValue(null);

    await consumer.send({ userId: 'gone' }, context);

    expect(emailService.sendEmail).not.toHaveBeenCalled();
  });

  it('dead-letters an email the provider rejected', async () => {
    emailService.sendEmail.mockRejectedValue(new EmailRejectedError('nope'));

    await expect(consumer.send({ userId: 'u1' }, context)).rejects.toThrow(
      NonRetryableMessageError,
    );
    expect(metrics.welcomeEmail).toHaveBeenCalledWith('rejected');
  });

  it('lets other failures be retried', async () => {
    emailService.sendEmail.mockRejectedValue(
      new Error('Email could not be sent'),
    );

    await expect(
      consumer.send({ userId: 'u1' }, context),
    ).rejects.not.toBeInstanceOf(NonRetryableMessageError);
  });
});
