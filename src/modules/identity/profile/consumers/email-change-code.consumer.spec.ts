import type { OutboxHandlerContext } from '@nestjs/outbox';
import { Repository } from 'typeorm';
import { EmailChangeCodeConsumer } from './email-change-code.consumer.js';
import { EmailChangeCodeMail } from '../mails/email-change-code.mail.js';
import { User } from '../../entities/user.entity.js';
import { VerificationService } from '../../verification/verification.service.js';
import { EmailSender } from '../../../../shared/email/email-sender.service.js';

describe('EmailChangeCodeConsumer', () => {
  const signal = new AbortController().signal;
  const contextAt = (createdAt: number) =>
    ({
      signal,
      message: { id: 'msg-1', createdAt },
    }) as unknown as OutboxHandlerContext;
  let userRepository: { findOne: ReturnType<typeof vi.fn> };
  let verification: { issueCode: ReturnType<typeof vi.fn> };
  let emailSender: { send: ReturnType<typeof vi.fn> };
  let consumer: EmailChangeCodeConsumer;

  beforeEach(() => {
    userRepository = {
      findOne: vi.fn().mockResolvedValue({
        id: 'u1',
        name: 'Ann',
        active: true,
        companyId: null,
      }),
    };
    let issued = 0;
    verification = {
      issueCode: vi.fn(() =>
        Promise.resolve({
          code: String(100000 + ++issued),
          newEmail: 'new@example.com',
        }),
      ),
    };
    emailSender = { send: vi.fn().mockResolvedValue(undefined) };
    consumer = new EmailChangeCodeConsumer(
      userRepository as unknown as Repository<User>,
      verification as unknown as VerificationService,
      emailSender as unknown as EmailSender,
    );
  });

  it('emails the code to the new address of the pending request', async () => {
    await consumer.send({ userId: 'u1', locale: 'ar' }, contextAt(Date.now()));

    expect(verification.issueCode).toHaveBeenCalledWith('u1', 'email-change');
    expect(emailSender.send).toHaveBeenCalledWith(
      'email-change-code',
      EmailChangeCodeMail,
      {
        to: 'new@example.com',
        data: { name: 'Ann', code: '100001', minutes: 10 },
        locale: 'ar',
        signal,
      },
    );
  });

  it('issues a new code on every delivery attempt', async () => {
    await consumer.send({ userId: 'u1', locale: 'en' }, contextAt(Date.now()));
    await consumer.send({ userId: 'u1', locale: 'en' }, contextAt(Date.now()));

    expect(verification.issueCode).toHaveBeenCalledTimes(2);
    const codes = emailSender.send.mock.calls.map(
      ([, , options]) => (options as { data: { code: string } }).data.code,
    );
    expect(codes).toEqual(['100001', '100002']);
  });

  it('drops a request older than a code lives', async () => {
    await consumer.send(
      { userId: 'u1', locale: 'en' },
      contextAt(Date.now() - 11 * 60_000),
    );

    expect(userRepository.findOne).not.toHaveBeenCalled();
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
      ...state,
    });

    await consumer.send({ userId: 'u1', locale: 'en' }, contextAt(Date.now()));

    expect(verification.issueCode).not.toHaveBeenCalled();
    expect(emailSender.send).not.toHaveBeenCalled();
  });

  it('skips a user that no longer exists', async () => {
    userRepository.findOne.mockResolvedValue(null);

    await consumer.send(
      { userId: 'gone', locale: 'en' },
      contextAt(Date.now()),
    );

    expect(verification.issueCode).not.toHaveBeenCalled();
    expect(emailSender.send).not.toHaveBeenCalled();
  });

  it.each([
    ['the request was invalidated', null],
    ['the request has no new address', { code: '123456', newEmail: null }],
  ])('sends nothing when %s', async (_, issued) => {
    verification.issueCode.mockResolvedValue(issued);

    await consumer.send({ userId: 'u1', locale: 'en' }, contextAt(Date.now()));

    expect(emailSender.send).not.toHaveBeenCalled();
  });

  it('lets a failed send fail the attempt, so the outbox retries with a new code', async () => {
    emailSender.send.mockRejectedValueOnce(new Error('SMTP down'));

    await expect(
      consumer.send({ userId: 'u1', locale: 'en' }, contextAt(Date.now())),
    ).rejects.toThrow('SMTP down');
    await consumer.send({ userId: 'u1', locale: 'en' }, contextAt(Date.now()));

    const codes = emailSender.send.mock.calls.map(
      ([, , options]) => (options as { data: { code: string } }).data.code,
    );
    expect(codes).toEqual(['100001', '100002']);
  });
});
