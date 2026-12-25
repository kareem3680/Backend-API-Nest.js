import type { OutboxHandlerContext } from '@nestjs/outbox';
import {
  WelcomeEmailConsumer,
  userCreatedMessage,
} from './welcome-email.consumer.js';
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
    await consumer.send({ userId: 'u1', locale: 'ar' }, context);

    expect(emailSender.send).toHaveBeenCalledWith('welcome', WelcomeMail, {
      to: 'a@example.com',
      data: { name: 'Ann' },
      locale: 'ar',
      signal,
      idempotencyKey: 'msg-1',
    });
  });

  it.each([
    ['no locale (a message queued before it existed)', undefined],
    ['an unsupported locale', 'fr'],
  ])('sends in English for %s', async (_, locale) => {
    await consumer.send(
      { userId: 'u1', locale } as Parameters<typeof consumer.send>[0],
      context,
    );

    expect(emailSender.send).toHaveBeenCalledWith(
      'welcome',
      WelcomeMail,
      expect.objectContaining({ locale: 'en' }),
    );
  });

  it.each([
    ['ar', 'ar'],
    ['en', 'en'],
    ['fr', 'en'],
    [undefined, 'en'],
  ])(
    'stores the request locale %s as %s in the outbox message',
    (locale, stored) => {
      expect(userCreatedMessage('u1', locale).payload).toEqual({
        userId: 'u1',
        locale: stored,
      });
    },
  );

  it('skips a user that no longer exists', async () => {
    usersRepository.findOne.mockResolvedValue(null);

    await consumer.send({ userId: 'gone' }, context);

    expect(emailSender.send).not.toHaveBeenCalled();
  });
});
