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
} from './session-validation.js';
import { User } from '../entities/user.entity.js';
import { Company } from '../entities/company.entity.js';
import { UsersRepository } from '../users/repository/users.repository.js';
import { SocketGateway } from '../../../shared/socket/socket.gateway.js';

describe('AuthService tokens', () => {
  const key = 'test-secret-that-is-at-least-32-bytes-long';
  let user: User;
  let usersRepository: {
    findOne: ReturnType<typeof vi.fn>;
    findWithCompany: ReturnType<typeof vi.fn>;
    findByEmailWithPassword: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    removeAllFcmTokens: ReturnType<typeof vi.fn>;
  };
  let storedHashes: Map<string, string>;
  const hasher = new PasswordHasher({ logN: 11 });
  let socketGateway: { disconnectUser: ReturnType<typeof vi.fn> };
  let service: AuthService;

  beforeEach(() => {
    user = Object.assign(new User(), {
      id: 'user-1',
      role: 'user',
      companyId: 'company-a',
      company: Object.assign(new Company(), { id: 'company-a', active: true }),
      active: true,
    });
    usersRepository = {
      findOne: vi.fn().mockImplementation(() => Promise.resolve(user)),
      findWithCompany: vi.fn().mockImplementation(() => Promise.resolve(user)),
      findByEmailWithPassword: vi.fn((email: string) =>
        Promise.resolve(email === 'a@example.com' ? user : null),
      ),
      update: vi.fn().mockResolvedValue(undefined),
      removeAllFcmTokens: vi.fn().mockResolvedValue(undefined),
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
    socketGateway = { disconnectUser: vi.fn() };
    const tokenService = new TokenService(new AuthenticationStorage(), {
      accessToken: { key, ttl: '15m' },
      refreshToken: { ttl: '30d' },
    });

    service = new AuthService(
      usersRepository as unknown as UsersRepository,
      tokenService,
      socketGateway as unknown as SocketGateway,
      hasher,
    );
  });

  describe('passwords', () => {
    it('signs in with a scrypt hash without rewriting it', async () => {
      user.password = await hasher.hash('Secret123');

      await expect(
        service.validateUser('a@example.com', 'Secret123'),
      ).resolves.toBe(user);
      expect(storedHashes.size).toBe(0);
    });

    it('refuses a legacy bcrypt hash, and keeps it', async () => {
      // bcrypt('Passw0rd', 8): such a password has to be reset.
      user.password =
        '$2b$08$PO0j2J.W1BCf/eX9ZP4HleRHJ/meOLvUx8Wt3GSYlryP7riEzmvDm';

      await expect(
        service.validateUser('a@example.com', 'Passw0rd'),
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

      await service.validateUser('a@example.com', 'Old12345');

      expect(storedHashes.size).toBe(0);
      expect(user.password).toBe(changed);
    });

    it('keeps an outdated hash when the password is wrong', async () => {
      user.password = await new PasswordHasher({ logN: 10 }).hash('Secret123');

      await expect(
        service.validateUser('a@example.com', 'wrong'),
      ).resolves.toBeNull();
      expect(storedHashes.size).toBe(0);
    });

    it('upgrades a scrypt hash made with weaker parameters', async () => {
      user.password = await new PasswordHasher({ logN: 10 }).hash('Secret123');

      await service.validateUser('a@example.com', 'Secret123');

      expect(hasher.needsRehash(storedHashes.get('user-1')!)).toBe(false);
    });

    it('runs a hash check for an unknown email too', async () => {
      const verify = vi.spyOn(hasher, 'verify');

      await expect(
        service.validateUser('nobody@example.com', 'Secret123'),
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

    const { accessToken, refreshToken } = await service.login({
      email: 'a@example.com',
      password: 'Secret123',
    });

    const claims = JSON.parse(
      Buffer.from(accessToken.split('.')[1], 'base64url').toString(),
    ) as Record<string, unknown>;
    expect(claims[PASSWORD_VERSION_CLAIM]).toBe(verifiedAt.getTime());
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

  it('revokes every refresh token and closes sockets on logout', async () => {
    const phone = await service.issueTokens(user);
    const laptop = await service.issueTokens(user);

    await service.logout('user-1');

    expect(usersRepository.removeAllFcmTokens).toHaveBeenCalledWith('user-1');
    await expect(service.refreshToken(phone.refreshToken)).rejects.toThrow(
      RefreshTokenError,
    );
    await expect(service.refreshToken(laptop.refreshToken)).rejects.toThrow(
      RefreshTokenError,
    );
    expect(socketGateway.disconnectUser).toHaveBeenCalledWith('user-1');
  });

  it('ends earlier sign-ins when tokens are reissued', async () => {
    const before = await service.issueTokens(user);

    const after = await service.reissueTokens(user);

    await expect(service.refreshToken(before.refreshToken)).rejects.toThrow(
      RefreshTokenError,
    );
    await expect(
      service.refreshToken(after.refreshToken),
    ).resolves.toMatchObject({ refreshToken: expect.any(String) as string });
  });
});
