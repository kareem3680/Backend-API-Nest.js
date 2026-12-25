import type { OutboxHandlerContext } from '@nestjs/outbox';
import { Repository } from 'typeorm';
import { ResetCodeEmailConsumer } from './reset-code-email.consumer.js';
import { ResetCodeMail } from '../mails/reset-code.mail.js';
import { User } from '../../entities/user.entity.js';
import { VerificationService } from '../../verification/verification.service.js';
import { EmailSender } from '../../../../shared/email/email-sender.service.js';

describe('ResetCodeEmailConsumer', () => {
  const signal = new AbortController().signal;
  const contextAt = (createdAt: number) =>
    ({
      signal,
      message: { id: 'msg-1', createdAt },
    }) as unknown as OutboxHandlerContext;
  let userRepository: { findOne: ReturnType<typeof vi.fn> };
  let verification: { issueCode: ReturnType<typeof vi.fn> };
  let emailSender: { send: ReturnType<typeof vi.fn> };
  let consumer: ResetCodeEmailConsumer;

  beforeEach(() => {
    userRepository = {
      findOne: vi.fn().mockResolvedValue({
        id: 'u1',
        name: 'Ann',
        email: 'a@example.com',
        active: true,
        companyId: null,
      }),
    };
    let issued = 0;
    verification = {
      issueCode: vi.fn(() =>
        Promise.resolve({ code: String(100000 + ++issued), newEmail: null }),
      ),
    };
    emailSender = { send: vi.fn().mockResolvedValue(undefined) };
    consumer = new ResetCodeEmailConsumer(
      userRepository as unknown as Repository<User>,
      verification as unknown as VerificationService,
      emailSender as unknown as EmailSender,
    );
  });

  it('emails the code issued for a password reset', async () => {
    await consumer.send({ userId: 'u1', resent: false }, contextAt(Date.now()));

    expect(verification.issueCode).toHaveBeenCalledWith('u1', 'password-reset');
    expect(emailSender.send).toHaveBeenCalledWith('reset-code', ResetCodeMail, {
      to: 'a@example.com',
      data: { name: 'Ann', code: '100001', minutes: 10, resent: false },
      locale: 'en',
      signal,
    });
  });

  it('issues the code before it reads the address and account state', async () => {
    await consumer.send({ userId: 'u1', resent: false }, contextAt(Date.now()));

    expect(verification.issueCode.mock.invocationCallOrder[0]).toBeLessThan(
      userRepository.findOne.mock.invocationCallOrder[0],
    );
  });

  it('mails the address current after the code was issued, when the email changed in between', async () => {
    // The email change commits while the code is being issued: the read that follows sees it.
    verification.issueCode.mockImplementationOnce(() => {
      userRepository.findOne.mockResolvedValue({
        id: 'u1',
        name: 'Ann',
        email: 'new@example.com',
        active: true,
        companyId: null,
      });
      return Promise.resolve({ code: '424242', newEmail: null });
    });

    await consumer.send({ userId: 'u1', resent: false }, contextAt(Date.now()));

    expect(emailSender.send).toHaveBeenCalledTimes(1);
    expect(emailSender.send).toHaveBeenCalledWith(
      'reset-code',
      ResetCodeMail,
      expect.objectContaining({ to: 'new@example.com' }),
    );
  });

  it('reads nothing and sends nothing when an email change removed the request first', async () => {
    verification.issueCode.mockResolvedValue(null);

    await consumer.send({ userId: 'u1', resent: false }, contextAt(Date.now()));

    expect(userRepository.findOne).not.toHaveBeenCalled();
    expect(emailSender.send).not.toHaveBeenCalled();
  });

  it('issues a new code on every delivery attempt', async () => {
    await consumer.send({ userId: 'u1', resent: true }, contextAt(Date.now()));
    await consumer.send({ userId: 'u1', resent: true }, contextAt(Date.now()));

    const codes = emailSender.send.mock.calls.map(
      ([, , options]) => (options as { data: { code: string } }).data.code,
    );
    expect(codes).toEqual(['100001', '100002']);
  });

  it('sends nothing once the request was invalidated', async () => {
    verification.issueCode.mockResolvedValue(null);

    await consumer.send({ userId: 'u1', resent: false }, contextAt(Date.now()));

    expect(emailSender.send).not.toHaveBeenCalled();
  });

  it('sends in the request language, and in English for older messages', async () => {
    await consumer.send(
      { userId: 'u1', resent: false, locale: 'ar' },
      contextAt(Date.now()),
    );
    await consumer.send({ userId: 'u1', resent: false }, contextAt(Date.now()));

    expect(
      emailSender.send.mock.calls.map(
        ([, , options]) => (options as { locale: string }).locale,
      ),
    ).toEqual(['ar', 'en']);
  });

  it('drops a request older than a code lives', async () => {
    await consumer.send(
      { userId: 'u1', resent: false },
      contextAt(Date.now() - 11 * 60_000),
    );

    expect(verification.issueCode).not.toHaveBeenCalled();
    expect(emailSender.send).not.toHaveBeenCalled();
  });

  it.each([
    ['deactivated', { active: false, companyId: null }],
    [
      'in a suspended company',
      { active: true, companyId: 'c1', company: { id: 'c1', active: false } },
    ],
  ])('sends no code to an account %s since the request', async (_, state) => {
    userRepository.findOne.mockResolvedValue({
      id: 'u1',
      name: 'Ann',
      email: 'a@example.com',
      ...state,
    });

    await consumer.send({ userId: 'u1', resent: false }, contextAt(Date.now()));

    // The code was issued before the account was read, but it never leaves the server, and a
    // blocked or deleted account can neither verify nor reset.
    expect(emailSender.send).not.toHaveBeenCalled();
  });

  it('skips a user that no longer exists', async () => {
    userRepository.findOne.mockResolvedValue(null);

    await consumer.send(
      { userId: 'gone', resent: false },
      contextAt(Date.now()),
    );

    // The code was issued before the account was read, but it never leaves the server, and a
    // blocked or deleted account can neither verify nor reset.
    expect(emailSender.send).not.toHaveBeenCalled();
  });
});
