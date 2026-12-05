import type { OutboxHandlerContext } from '@nestjs/outbox';
import { WelcomeEmailConsumer } from './welcome-email.consumer.js';
import { WelcomeMail } from '../mails/welcome.mail.js';
import { UsersRepository } from '../repository/users.repository.js';
import { EmailSender } from '../../../../shared/email/email-sender.service.js';

describe('WelcomeEmailConsumer', () => {
  const signal = new AbortController().signal;
  const context = {
    signal,
    message: { id: 'msg-1' },
  } as unknown as OutboxHandlerContext;
  let usersRepository: { findOne: ReturnType<typeof vi.fn> };
  let emailSender: { send: ReturnType<typeof vi.fn> };
  let consumer: WelcomeEmailConsumer;

  beforeEach(() => {
    usersRepository = {
      findOne: vi
        .fn()
        .mockResolvedValue({ id: 'u1', name: 'Ann', email: 'a@example.com' }),
    };
    emailSender = { send: vi.fn().mockResolvedValue(undefined) };
    consumer = new WelcomeEmailConsumer(
      usersRepository as unknown as UsersRepository,
      emailSender as unknown as EmailSender,
    );
  });

  it('sends to the stored address, keyed by the outbox message', async () => {
    await consumer.send({ userId: 'u1' }, context);

    expect(emailSender.send).toHaveBeenCalledWith('welcome', WelcomeMail, {
      to: 'a@example.com',
      data: { name: 'Ann' },
      signal,
      idempotencyKey: 'msg-1',
    });
  });

  it('skips a user that no longer exists', async () => {
    usersRepository.findOne.mockResolvedValue(null);

    await consumer.send({ userId: 'gone' }, context);

    expect(emailSender.send).not.toHaveBeenCalled();
  });
});
