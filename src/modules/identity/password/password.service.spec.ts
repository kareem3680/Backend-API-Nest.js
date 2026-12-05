import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { PasswordHasher } from '@nestjs/authentication';
import { PasswordService } from './password.service.js';
import { User } from '../entities/user.entity.js';
import { AuthService } from '../auth/auth.service.js';
import { EmailService } from '../../../shared/email/email.service.js';
import { CacheService } from '../../../shared/cache/cache.service.js';
import { SocketGateway } from '../../../shared/socket/socket.gateway.js';
import { sha256Hex } from '../../../common/utils/token-hash.util.js';

describe('PasswordService reset flow', () => {
  let users: Map<string, User>;
  let counters: Map<string, number>;
  let cacheService: Record<
    'incrementOrFail' | 'deleteCounter',
    ReturnType<typeof vi.fn>
  >;
  let emailService: { sendEmail: ReturnType<typeof vi.fn> };
  let service: PasswordService;

  const buildUser = (email: string, overrides: Partial<User> = {}): User =>
    Object.assign(new User(), {
      id: `id-${email}`,
      email,
      name: 'Test',
      passwordResetCode: null,
      passwordResetCodeExpiresAt: null,
      passwordResetCodeVerified: null,
      lastResetCodeSentAt: null,
      resetCodeRequests: [],
      ...overrides,
    });

  const pendingCode = (code: string, overrides: Partial<User> = {}) => ({
    passwordResetCode: sha256Hex(code),
    passwordResetCodeExpiresAt: new Date(Date.now() + 60_000),
    passwordResetCodeVerified: false,
    ...overrides,
  });

  beforeEach(() => {
    users = new Map();
    counters = new Map();
    emailService = { sendEmail: vi.fn().mockResolvedValue(true) };

    const userRepository = {
      findOne: vi.fn(({ where }: { where: { email: string } }) =>
        Promise.resolve(users.get(where.email) ?? null),
      ),
      save: vi.fn((user: User) => Promise.resolve(user)),
    };
    cacheService = {
      incrementOrFail: vi.fn((key: string) => {
        const count = (counters.get(key) ?? 0) + 1;
        counters.set(key, count);
        return Promise.resolve(count);
      }),
      deleteCounter: vi.fn((key: string) => {
        counters.delete(key);
        return Promise.resolve();
      }),
    };
    const authService = {
      reissueTokens: vi
        .fn()
        .mockResolvedValue({ accessToken: 'a', refreshToken: 'r' }),
    };

    service = new PasswordService(
      userRepository as unknown as Repository<User>,
      emailService as unknown as EmailService,
      cacheService as unknown as CacheService,
      { disconnectUser: vi.fn() } as unknown as SocketGateway,
      authService as unknown as AuthService,
      new PasswordHasher({ logN: 10 }),
    );
  });

  it('answers unknown emails without sending anything', async () => {
    await expect(
      service.sendResetCode('nobody@example.com'),
    ).resolves.toBeUndefined();
    await expect(
      service.resendResetCode('nobody@example.com'),
    ).resolves.toBeUndefined();
    expect(emailService.sendEmail).not.toHaveBeenCalled();
  });

  it('sends a 6-digit code and stores only its hash', async () => {
    const user = buildUser('a@example.com');
    users.set(user.email!, user);

    await service.sendResetCode('a@example.com');

    const sent = emailService.sendEmail.mock.calls[0][0] as { message: string };
    const code = /is (\d{6})\./.exec(sent.message)![1];
    expect(user.passwordResetCode).toBe(sha256Hex(code));
  });

  it('ignores a second request inside the cooldown', async () => {
    users.set(
      'a@example.com',
      buildUser('a@example.com', { lastResetCodeSentAt: new Date() }),
    );

    await service.sendResetCode('a@example.com');

    expect(emailService.sendEmail).not.toHaveBeenCalled();
  });

  it("does not verify another user's code", async () => {
    users.set('victim@example.com', buildUser('victim@example.com'));
    users.set(
      'other@example.com',
      buildUser('other@example.com', pendingCode('123456')),
    );

    await expect(
      service.verifyResetCode('victim@example.com', '123456'),
    ).rejects.toThrow(UnauthorizedException);
    expect(
      users.get('victim@example.com')!.passwordResetCodeVerified,
    ).toBeNull();
  });

  it('invalidates the code after 5 wrong attempts', async () => {
    const user = buildUser('a@example.com', pendingCode('123456'));
    users.set(user.email!, user);

    for (let i = 0; i < 5; i++) {
      await expect(
        service.verifyResetCode('a@example.com', '000000'),
      ).rejects.toThrow(UnauthorizedException);
    }

    expect(user.passwordResetCode).toBeNull();
    await expect(
      service.verifyResetCode('a@example.com', '123456'),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('accepts no code after 5 concurrent attempts, the right one included', async () => {
    const user = buildUser('a@example.com', pendingCode('123456'));
    users.set(user.email!, user);

    const results = await Promise.allSettled([
      ...Array.from({ length: 5 }, () =>
        service.verifyResetCode('a@example.com', '000000'),
      ),
      service.verifyResetCode('a@example.com', '123456'),
    ]);

    expect(results.every((result) => result.status === 'rejected')).toBe(true);
    expect(user.passwordResetCodeVerified).not.toBe(true);
  });

  it('checks no code while the attempt counter is unavailable', async () => {
    const user = buildUser('a@example.com', pendingCode('123456'));
    users.set(user.email!, user);
    cacheService.incrementOrFail.mockRejectedValue(new Error('Redis down'));

    await expect(
      service.verifyResetCode('a@example.com', '123456'),
    ).rejects.toThrow('Redis down');
    expect(user.passwordResetCodeVerified).toBe(false);
  });

  it('verifies the right code for the right email', async () => {
    const user = buildUser('a@example.com', pendingCode('123456'));
    users.set(user.email!, user);

    await service.verifyResetCode('a@example.com', '123456');

    expect(user.passwordResetCodeVerified).toBe(true);
  });

  it('refuses a reset without verification', async () => {
    users.set(
      'a@example.com',
      buildUser('a@example.com', pendingCode('123456')),
    );

    await expect(
      service.resetPassword('a@example.com', 'newPass1', 'newPass1'),
    ).rejects.toThrow(BadRequestException);
  });

  it('refuses a reset once the verified code has expired', async () => {
    users.set(
      'a@example.com',
      buildUser(
        'a@example.com',
        pendingCode('123456', {
          passwordResetCodeVerified: true,
          passwordResetCodeExpiresAt: new Date(Date.now() - 1000),
        }),
      ),
    );

    await expect(
      service.resetPassword('a@example.com', 'newPass1', 'newPass1'),
    ).rejects.toThrow(BadRequestException);
  });

  it('resets a verified password and clears the code', async () => {
    const user = buildUser(
      'a@example.com',
      pendingCode('123456', { passwordResetCodeVerified: true }),
    );
    users.set(user.email!, user);

    await service.resetPassword('a@example.com', 'newPass1', 'newPass1');

    expect(user.passwordResetCode).toBeNull();
    expect(user.passwordResetCodeVerified).toBeNull();
    expect(user.changedPasswordAt).toBeInstanceOf(Date);
    expect(user.password).toMatch(/^\$scrypt\$/);
  });
});
