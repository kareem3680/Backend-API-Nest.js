import {
  AuthenticationError,
  AuthenticationStorage,
  PasswordHasher,
  RefreshTokenError,
  TokenService,
} from '@nestjs/authentication';
import { AuthService } from './auth.service.js';
import {
  PASSWORD_VERSION_CLAIM,
  SESSION_ERRORS,
  SESSION_VERSION_CLAIM,
} from './session-validation.js';
import { DataSource } from 'typeorm';
import { User } from '../entities/user.entity.js';
import { UserFcmToken } from '../entities/user-fcm-token.entity.js';
import { Company } from '../entities/company.entity.js';
import { UsersRepository } from '../users/repository/users.repository.js';
import { RedisThrottlerStorage } from '../../../shared/cache/redis-throttler.storage.js';
import { PasswordAttempts } from './password-attempts.service.js';
import { SocketGateway } from '../../../shared/socket/socket.gateway.js';

const IP = '203.0.113.7';

describe('AuthService tokens', () => {
  const key = 'test-secret-that-is-at-least-32-bytes-long';
  let user: User;
  let usersRepository: {
    findOne: ReturnType<typeof vi.fn>;
    findWithCompany: ReturnType<typeof vi.fn>;
    findByEmailWithPassword: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  let storedHashes: Map<string, string>;
  const hasher = new PasswordHasher({ logN: 11 });
  let socketGateway: { disconnectSessions: ReturnType<typeof vi.fn> };
  let storage: Record<'increment' | 'reset', ReturnType<typeof vi.fn>>;
  let manager: Record<'query' | 'delete', ReturnType<typeof vi.fn>>;
  let service: AuthService;

  beforeEach(() => {
    user = Object.assign(new User(), {
      id: 'user-1',
      role: 'user',
      companyId: 'company-a',
      company: Object.assign(new Company(), { id: 'company-a', active: true }),
      active: true,
      sessionVersion: 0,
    });
    usersRepository = {
      findOne: vi.fn().mockImplementation(() => Promise.resolve(user)),
      findWithCompany: vi.fn().mockImplementation(() => Promise.resolve(user)),
      findByEmailWithPassword: vi.fn((email: string) =>
        Promise.resolve(email === 'a@example.com' ? user : null),
      ),
      update: vi.fn().mockResolvedValue(undefined),
    };
    storedHashes = new Map();
    Object.assign(usersRepository, {
      getRepository: () => ({
        update: (
          where: { id: string; password: string },
          { password }: { password: string },
        ) => {
          if (where.password !== user.password) {
            return Promise.resolve({ affected: 0 });
          }
          storedHashes.set(where.id, password);
          return Promise.resolve({ affected: 1 });
        },
      }),
    });
    socketGateway = { disconnectSessions: vi.fn() };
    storage = {
      increment: vi.fn().mockResolvedValue({ isBlocked: false }),
      reset: vi.fn().mockResolvedValue(undefined),
    };
    manager = {
      query: vi.fn((sql: string) => {
        if (!sql.startsWith('UPDATE users')) {
          return Promise.resolve([]);
        }
        user.sessionVersion += 1;
        const row = { id: user.id, session_version: user.sessionVersion };
        return Promise.resolve([[row], 1]);
      }),
      delete: vi.fn(),
    };
    const tokenService = new TokenService(new AuthenticationStorage(), {
      accessToken: { key, ttl: '15m' },
      refreshToken: { ttl: '30d' },
    });

    service = new AuthService(
      usersRepository as unknown as UsersRepository,
      tokenService,
      socketGateway as unknown as SocketGateway,
      hasher,
      {
        transaction: (work: (tx: typeof manager) => Promise<unknown>) =>
          work(manager),
      } as unknown as DataSource,
      new PasswordAttempts(storage as unknown as RedisThrottlerStorage),
    );
  });

  describe('passwords', () => {
    it('signs in with a scrypt hash without rewriting it', async () => {
      user.password = await hasher.hash('Secret123');

      await expect(
        service.validateUser('a@example.com', 'Secret123', IP),
      ).resolves.toBe(user);
      expect(storedHashes.size).toBe(0);
    });

    it('refuses a legacy bcrypt hash, and keeps it', async () => {
      // bcrypt('Passw0rd', 8): such a password has to be reset.
      user.password =
        '$2b$08$PO0j2J.W1BCf/eX9ZP4HleRHJ/meOLvUx8Wt3GSYlryP7riEzmvDm';

      await expect(
        service.validateUser('a@example.com', 'Passw0rd', IP),
      ).resolves.toBeNull();
      expect(storedHashes.size).toBe(0);
    });

    it('does not revert a password changed during sign-in', async () => {
      const legacy = await new PasswordHasher({ logN: 10 }).hash('Old12345');
      user.password = legacy;
      const changed = await hasher.hash('New12345');
      usersRepository.findByEmailWithPassword.mockImplementationOnce(() => {
        const snapshot = Object.assign(new User(), user, { password: legacy });
        user.password = changed;
        return Promise.resolve(snapshot);
      });

      await service.validateUser('a@example.com', 'Old12345', IP);

      expect(storedHashes.size).toBe(0);
      expect(user.password).toBe(changed);
    });

    it('keeps an outdated hash when the password is wrong', async () => {
      user.password = await new PasswordHasher({ logN: 10 }).hash('Secret123');

      await expect(
        service.validateUser('a@example.com', 'wrong', IP),
      ).resolves.toBeNull();
      expect(storedHashes.size).toBe(0);
    });

    it('upgrades a scrypt hash made with weaker parameters', async () => {
      user.password = await new PasswordHasher({ logN: 10 }).hash('Secret123');

      await service.validateUser('a@example.com', 'Secret123', IP);

      expect(hasher.needsRehash(storedHashes.get('user-1')!)).toBe(false);
    });

    it('checks no password while the account and address are over the limit', async () => {
      storage.increment.mockResolvedValue({
        isBlocked: true,
        timeToBlockExpire: 42,
      });
      const verify = vi.spyOn(hasher, 'verify');

      for (const email of ['a@example.com', 'nobody@example.com']) {
        await expect(
          service.validateUser(email, 'Secret123', IP),
        ).rejects.toMatchObject({ status: 429, retryAfterSeconds: 42 });
      }
      expect(verify).not.toHaveBeenCalled();
      verify.mockRestore();
    });

    it('counts every attempt before the check, and clears the count only for a right password', async () => {
      user.password = await hasher.hash('Secret123');

      await service.validateUser('a@example.com', 'wrong', IP);
      await service.validateUser('nobody@example.com', 'wrong', IP);
      expect(storage.increment).toHaveBeenCalledTimes(2);
      expect(storage.reset).not.toHaveBeenCalled();

      await service.validateUser('a@example.com', 'Secret123', IP);
      expect(storage.reset).toHaveBeenCalledTimes(1);
      const keys = storage.increment.mock.calls.map(([key]) => String(key));
      expect(keys[0]).toBe(keys[2]);
      expect(keys[1]).not.toBe(keys[0]);
      expect(keys.join()).not.toMatch(/example|203\.0/);
    });

    it('runs a hash check for an unknown email too', async () => {
      const verify = vi.spyOn(hasher, 'verify');

      await expect(
        service.validateUser('nobody@example.com', 'Secret123', IP),
      ).resolves.toBeNull();
      expect(verify).toHaveBeenCalledWith('Secret123', undefined);
      verify.mockRestore();
    });
  });

  it('rotates the refresh token', async () => {
    const tokens = await service.issueTokens(user);

    const next = await service.refreshToken(tokens.refreshToken);

    expect(next.accessToken).toEqual(expect.any(String));
    expect(next.refreshToken).not.toBe(tokens.refreshToken);
  });

  it('ends the whole sign-in when a spent refresh token is reused', async () => {
    const tokens = await service.issueTokens(user);
    const next = await service.refreshToken(tokens.refreshToken);

    await expect(service.refreshToken(tokens.refreshToken)).rejects.toThrow(
      RefreshTokenError,
    );
    await expect(service.refreshToken(next.refreshToken)).rejects.toThrow(
      RefreshTokenError,
    );
  });

  it('rejects an access token at the refresh endpoint', async () => {
    const tokens = await service.issueTokens(user);

    await expect(service.refreshToken(tokens.accessToken)).rejects.toThrow(
      RefreshTokenError,
    );
  });

  it('refuses to refresh for a deactivated user without spending the token', async () => {
    const tokens = await service.issueTokens(user);
    user.active = false;

    await expect(service.refreshToken(tokens.refreshToken)).rejects.toThrow(
      new AuthenticationError(SESSION_ERRORS.DEACTIVATED),
    );

    user.active = true;
    await expect(
      service.refreshToken(tokens.refreshToken),
    ).resolves.toMatchObject({ refreshToken: expect.any(String) as string });
  });

  it('refuses to refresh a sign-in made a millisecond before a password change, without revocation', async () => {
    const now = new Date('2026-12-24T10:00:00.400Z');
    vi.useFakeTimers({ now, toFake: ['Date'] });
    try {
      const tokens = await service.issueTokens(user);
      user.changedPasswordAt = new Date(now.getTime() + 1);

      await expect(service.refreshToken(tokens.refreshToken)).rejects.toThrow(
        SESSION_ERRORS.PASSWORD_CHANGED,
      );

      // A sign-in at the moment of the change, having verified the new password, refreshes.
      user.changedPasswordAt = now;
      const signedInAtChange = await service.issueTokens(user);
      await expect(
        service.refreshToken(signedInAtChange.refreshToken),
      ).resolves.toMatchObject({ refreshToken: expect.any(String) as string });
    } finally {
      vi.useRealTimers();
    }
  });

  it('signs a log-in with the password version it verified, not a newer one read afterwards', async () => {
    const verifiedAt = new Date('2026-12-24T09:00:00.000Z');
    user.password = await hasher.hash('Secret123');
    user.changedPasswordAt = verifiedAt;
    const changedMeanwhile = Object.assign(new User(), user, {
      changedPasswordAt: new Date('2026-12-24T10:00:00.000Z'),
    });
    usersRepository.findOne.mockResolvedValueOnce(changedMeanwhile);

    const { accessToken, refreshToken } = await service.login(
      { email: 'a@example.com', password: 'Secret123' },
      IP,
    );

    const claims = JSON.parse(
      Buffer.from(accessToken.split('.')[1], 'base64url').toString(),
    ) as Record<string, unknown>;
    expect(claims[PASSWORD_VERSION_CLAIM]).toBe(verifiedAt.getTime());
    expect(claims[SESSION_VERSION_CLAIM]).toBe(0);
    user.changedPasswordAt = changedMeanwhile.changedPasswordAt;
    await expect(service.refreshToken(refreshToken)).rejects.toThrow(
      SESSION_ERRORS.PASSWORD_CHANGED,
    );
  });

  it('refuses to refresh for a member of a suspended company', async () => {
    const tokens = await service.issueTokens(user);
    user.company!.active = false;

    await expect(service.refreshToken(tokens.refreshToken)).rejects.toThrow(
      SESSION_ERRORS.COMPANY_SUSPENDED,
    );
  });

  it('ends every session and closes its sockets on logout, and a new sign-in works', async () => {
    const phone = await service.issueTokens(user);
    const laptop = await service.issueTokens(user);

    await service.logout('user-1');

    expect(manager.delete).toHaveBeenCalledWith(UserFcmToken, {
      userId: 'user-1',
    });
    for (const { refreshToken } of [phone, laptop]) {
      await expect(service.refreshToken(refreshToken)).rejects.toThrow(
        SESSION_ERRORS.ENDED,
      );
    }
    expect(socketGateway.disconnectSessions).toHaveBeenCalledWith('user-1', 0);

    const next = await service.issueTokens(user);
    await expect(
      service.refreshToken(next.refreshToken),
    ).resolves.toMatchObject({ refreshToken: expect.any(String) as string });
  });
});
