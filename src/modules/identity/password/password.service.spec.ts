import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { PasswordHasher } from '@nestjs/authentication';
import { PasswordService } from './password.service.js';
import { UserFcmToken } from '../entities/user-fcm-token.entity.js';
import { User } from '../entities/user.entity.js';
import { Company } from '../entities/company.entity.js';
import { AuthService } from '../auth/auth.service.js';
import { VerificationService } from '../verification/verification.service.js';
import { SocketGateway } from '../../../shared/socket/socket.gateway.js';
import { RESET_CODE_REQUESTED } from './consumers/reset-code-email.consumer.js';

const TOKEN = 't'.repeat(43);

describe('PasswordService reset flow', () => {
  let users: Map<string, User>;
  let verification: Record<
    | 'request'
    | 'hasPendingRequest'
    | 'hasValidToken'
    | 'verifyCode'
    | 'consumeToken'
    | 'invalidateAll',
    ReturnType<typeof vi.fn>
  >;
  let manager: Record<
    'findOne' | 'update' | 'save' | 'delete' | 'query',
    ReturnType<typeof vi.fn>
  >;
  let disconnectSessions: ReturnType<typeof vi.fn>;
  let hasher: PasswordHasher;
  let authService: Record<
    'issueTokens' | 'verifyCurrentPassword',
    ReturnType<typeof vi.fn>
  >;
  let service: PasswordService;

  const addUser = (email: string, state: Partial<User> = {}): User => {
    const user = Object.assign(new User(), {
      id: `id-${email}`,
      email,
      name: 'Test',
      active: true,
      companyId: null,
      ...state,
    });
    users.set(email, user);
    return user;
  };

  beforeEach(() => {
    users = new Map();
    verification = {
      request: vi.fn().mockResolvedValue(true),
      hasPendingRequest: vi.fn().mockResolvedValue(true),
      hasValidToken: vi.fn().mockResolvedValue(true),
      verifyCode: vi.fn().mockResolvedValue(TOKEN),
      consumeToken: vi.fn().mockResolvedValue({ newEmail: null }),
      invalidateAll: vi.fn(),
    };
    const findUser = (id?: string) =>
      [...users.values()].find((user) => user.id === id);
    manager = {
      findOne: vi.fn((entity: unknown, { where }: { where: { id: string } }) =>
        Promise.resolve(
          (entity === Company
            ? [...users.values()].find((user) => user.companyId === where.id)
                ?.company
            : findUser(where.id)) ?? null,
        ),
      ),
      update: vi.fn(
        (_entity: unknown, { id }: { id: string }, values: Partial<User>) => {
          const user = [...users.values()].find((u) => u.id === id)!;
          Object.assign(user, values);
          return Promise.resolve({ affected: 1 });
        },
      ),
      save: vi.fn(),
      delete: vi.fn(),
      query: vi.fn((sql: string, [ids]: [string[]]) =>
        Promise.resolve(
          sql.startsWith('UPDATE users')
            ? [ids.map((id) => ({ id, session_version: 5 })), ids.length]
            : [],
        ),
      ),
    };
    const userRepository = {
      manager: {
        transaction: (work: (tx: typeof manager) => Promise<unknown>) =>
          work(manager),
      },
      findOne: vi.fn(({ where }: { where: { email?: string; id?: string } }) =>
        Promise.resolve(
          (where.email
            ? users.get(where.email)
            : [...users.values()].find((u) => u.id === where.id)) ?? null,
        ),
      ),
    };
    authService = {
      issueTokens: vi
        .fn()
        .mockResolvedValue({ accessToken: 'a', refreshToken: 'r' }),
      verifyCurrentPassword: vi.fn().mockResolvedValue(true),
    };

    service = new PasswordService(
      userRepository as unknown as Repository<User>,
      verification as unknown as VerificationService,
      {
        disconnectSessions: (disconnectSessions = vi.fn()),
      } as unknown as SocketGateway,
      authService as unknown as AuthService,
      (hasher = new PasswordHasher({ logN: 10 })),
    );
  });

  it('answers unknown emails without requesting anything', async () => {
    await expect(
      service.sendResetCode('nobody@example.com'),
    ).resolves.toBeUndefined();
    await expect(
      service.resendResetCode('nobody@example.com'),
    ).resolves.toBeUndefined();
    expect(verification.request).not.toHaveBeenCalled();
  });

  it('requests a reset code, with no code in the message', async () => {
    const user = addUser('a@example.com');

    await service.sendResetCode('a@example.com', 'ar');

    expect(verification.request).toHaveBeenCalledWith(
      user.id,
      'password-reset',
      {
        topic: RESET_CODE_REQUESTED,
        payload: { userId: user.id, resent: false, locale: 'ar' },
        key: `password-reset:${user.id}`,
      },
    );
  });

  it('resends only while a request is pending', async () => {
    const user = addUser('a@example.com');
    verification.hasPendingRequest.mockResolvedValueOnce(false);
    await service.resendResetCode('a@example.com');
    expect(verification.request).not.toHaveBeenCalled();

    await service.resendResetCode('a@example.com', 'fr-FR');

    expect(verification.hasPendingRequest).toHaveBeenCalledWith(
      user.id,
      'password-reset',
    );
    expect(verification.request).toHaveBeenCalledWith(
      user.id,
      'password-reset',
      expect.objectContaining({
        payload: { userId: user.id, resent: true, locale: 'en' },
      }),
    );
  });

  it('returns the reset token of a verified code', async () => {
    const user = addUser('a@example.com');

    await expect(
      service.verifyResetCode('a@example.com', '123456'),
    ).resolves.toBe(TOKEN);
    expect(verification.verifyCode).toHaveBeenCalledWith(
      user.id,
      'password-reset',
      '123456',
    );
  });

  it('refuses a wrong code', async () => {
    addUser('a@example.com');
    verification.verifyCode.mockResolvedValue(null);

    await expect(
      service.verifyResetCode('a@example.com', '000000'),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('resets the password with the reset token, and invalidates every pending code', async () => {
    const user = addUser('a@example.com');

    await service.resetPassword('a@example.com', TOKEN, 'newPass1', 'newPass1');

    expect(verification.consumeToken).toHaveBeenCalledWith(
      manager,
      user.id,
      'password-reset',
      TOKEN,
    );
    expect(verification.invalidateAll).toHaveBeenCalledWith(manager, user.id);
    expect(manager.delete).toHaveBeenCalledWith(UserFcmToken, {
      userId: user.id,
    });
    expect(user.changedPasswordAt).toBeInstanceOf(Date);
    expect(user.password).toMatch(/^\$scrypt\$/);
    expect(user.sessionVersion).toBe(5);
    expect(authService.issueTokens).toHaveBeenCalledWith(user);
    expect(disconnectSessions).toHaveBeenCalledWith(user.id, 4);
  });

  it('refuses a reset whose token is wrong, used or expired', async () => {
    const user = addUser('a@example.com');
    verification.consumeToken.mockResolvedValue(null);

    await expect(
      service.resetPassword('a@example.com', TOKEN, 'newPass1', 'newPass1'),
    ).rejects.toThrow(BadRequestException);
    expect(user.changedPasswordAt).toBeUndefined();
    expect(verification.invalidateAll).not.toHaveBeenCalled();
  });

  it('checks the token before hashing the password, and spends nothing for a wrong one', async () => {
    const user = addUser('a@example.com');
    verification.hasValidToken.mockResolvedValue(false);
    const hash = vi.spyOn(hasher, 'hash');

    await expect(
      service.resetPassword('a@example.com', TOKEN, 'newPass1', 'newPass1'),
    ).rejects.toThrow(BadRequestException);

    expect(verification.hasValidToken).toHaveBeenCalledWith(
      user.id,
      'password-reset',
      TOKEN,
    );
    expect(hash).not.toHaveBeenCalled();
    expect(verification.consumeToken).not.toHaveBeenCalled();
    expect(manager.delete).not.toHaveBeenCalled();
  });

  it('refuses mismatched passwords before spending the token', async () => {
    addUser('a@example.com');

    await expect(
      service.resetPassword('a@example.com', TOKEN, 'newPass1', 'newPass2'),
    ).rejects.toThrow(BadRequestException);
    expect(verification.consumeToken).not.toHaveBeenCalled();
  });

  it('invalidates pending codes when the signed-in user changes the password', async () => {
    const user = addUser('a@example.com');
    const verifiedHash = user.password;

    await service.updateMyPassword(user.id, 'old', 'newPass1', 'newPass1');

    expect(manager.update).toHaveBeenCalledWith(
      User,
      { id: user.id, password: verifiedHash },
      { password: expect.any(String), changedPasswordAt: expect.any(Date) },
    );
    expect(user.password).not.toBe(verifiedHash);
    expect(verification.invalidateAll).toHaveBeenCalledWith(manager, user.id);
    expect(manager.delete).toHaveBeenCalledWith(UserFcmToken, {
      userId: user.id,
    });
  });

  it('writes nothing and answers like a wrong password when the verified password was replaced meanwhile', async () => {
    const user = addUser('a@example.com');
    manager.update.mockResolvedValueOnce({ affected: 0 });

    await expect(
      service.updateMyPassword(user.id, 'old', 'newPass1', 'newPass1'),
    ).rejects.toThrow(
      new UnauthorizedException('errors.password.currentInvalid'),
    );

    expect(manager.delete).not.toHaveBeenCalled();
    expect(verification.invalidateAll).not.toHaveBeenCalled();
    expect(manager.query).not.toHaveBeenCalled();
    expect(authService.issueTokens).not.toHaveBeenCalled();
  });

  describe.each([
    ['a deactivated account', { active: false }],
    [
      'an account of a suspended company',
      {
        companyId: 'c1',
        company: Object.assign(new Company(), { id: 'c1', active: false }),
      },
    ],
  ])('for %s', (_, state: Partial<User>) => {
    it('answers like an unknown email and requests nothing', async () => {
      addUser('a@example.com', state);

      await expect(
        service.sendResetCode('a@example.com'),
      ).resolves.toBeUndefined();
      await expect(
        service.resendResetCode('a@example.com'),
      ).resolves.toBeUndefined();

      expect(verification.request).not.toHaveBeenCalled();
    });

    it('refuses a code issued before, and a reset with a token issued before', async () => {
      const user = addUser('a@example.com', state);

      await expect(
        service.verifyResetCode('a@example.com', '123456'),
      ).rejects.toThrow(UnauthorizedException);
      await expect(
        service.resetPassword(
          'a@example.com',
          TOKEN,
          'newPassw0rd',
          'newPassw0rd',
        ),
      ).rejects.toThrow(BadRequestException);

      expect(verification.verifyCode).not.toHaveBeenCalled();
      expect(verification.consumeToken).not.toHaveBeenCalled();
      expect(user.password).toBeUndefined();
    });
  });
});
