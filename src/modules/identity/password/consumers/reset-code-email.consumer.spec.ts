import type { OutboxHandlerContext } from '@nestjs/outbox';
import { Repository } from 'typeorm';
import { ResetCodeEmailConsumer } from './reset-code-email.consumer.js';
import { ResetCodeMail } from '../mails/reset-code.mail.js';
import { User } from '../../entities/user.entity.js';
import { PasswordResetCode } from '../../entities/password-reset-code.entity.js';
import { EmailSender } from '../../../../shared/email/email-sender.service.js';
import { CacheService } from '../../../../shared/cache/cache.service.js';
import { sha256Hex } from '../../../../common/utils/token-hash.util.js';

describe('ResetCodeEmailConsumer', () => {
  const signal = new AbortController().signal;
  const contextAt = (createdAt: number) =>
    ({
      signal,
      message: { id: 'msg-1', createdAt },
    }) as unknown as OutboxHandlerContext;
  let userRepository: { findOne: ReturnType<typeof vi.fn> };
  let resetCodes: { upsert: ReturnType<typeof vi.fn> };
  let cacheService: { deleteCounter: ReturnType<typeof vi.fn> };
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
    resetCodes = { upsert: vi.fn().mockResolvedValue(undefined) };
    cacheService = { deleteCounter: vi.fn().mockResolvedValue(undefined) };
    emailSender = { send: vi.fn().mockResolvedValue(undefined) };
    consumer = new ResetCodeEmailConsumer(
      userRepository as unknown as Repository<User>,
      resetCodes as unknown as Repository<PasswordResetCode>,
      cacheService as unknown as CacheService,
      emailSender as unknown as EmailSender,
    );
  });

  it('stores only the hash of the code it emails, and resets the attempt counter', async () => {
    await consumer.send({ userId: 'u1', resent: false }, contextAt(Date.now()));

    const [kind, mail, options] = emailSender.send.mock.calls[0] as [
      string,
      unknown,
      { to: string; data: { code: string; resent: boolean } },
    ];
    expect(kind).toBe('reset-code');
    expect(mail).toBe(ResetCodeMail);
    expect(options.to).toBe('a@example.com');
    expect(options.data.code).toMatch(/^\d{6}$/);
    expect(resetCodes.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'u1',
        codeHash: sha256Hex(options.data.code),
        verified: false,
      }),
      ['userId'],
    );
    expect(cacheService.deleteCounter).toHaveBeenCalledWith(
      'password-reset:attempts:u1',
    );
  });

  it('issues a new code on every delivery attempt', async () => {
    await consumer.send({ userId: 'u1', resent: true }, contextAt(Date.now()));
    await consumer.send({ userId: 'u1', resent: true }, contextAt(Date.now()));

    const codes = emailSender.send.mock.calls.map(
      ([, , options]) => (options as { data: { code: string } }).data.code,
    );
    const hashes = resetCodes.upsert.mock.calls.map(
      ([values]) => (values as { codeHash: string }).codeHash,
    );
    expect(hashes).toEqual(codes.map((code) => sha256Hex(code)));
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

    expect(resetCodes.upsert).not.toHaveBeenCalled();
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

    expect(resetCodes.upsert).not.toHaveBeenCalled();
    expect(emailSender.send).not.toHaveBeenCalled();
  });

  it('skips a user that no longer exists', async () => {
    userRepository.findOne.mockResolvedValue(null);

    await consumer.send(
      { userId: 'gone', resent: false },
      contextAt(Date.now()),
    );

    expect(resetCodes.upsert).not.toHaveBeenCalled();
    expect(emailSender.send).not.toHaveBeenCalled();
  });
});
