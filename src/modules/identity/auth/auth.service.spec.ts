import {
  AuthenticationError,
  AuthenticationStorage,
  RefreshTokenError,
  TokenService,
} from '@nestjs/authentication';
import { AuthService } from './auth.service.js';
import { SESSION_ERRORS } from './session-validation.js';
import { User } from '../entities/user.entity.js';
import { Company } from '../entities/company.entity.js';
import { UsersRepository } from '../users/repository/users.repository.js';
import { EmailService } from '../../../shared/email/email.service.js';
import { SocketGateway } from '../../../shared/socket/socket.gateway.js';

describe('AuthService tokens', () => {
  const key = 'test-secret-that-is-at-least-32-bytes-long';
  let user: User;
  let usersRepository: {
    findOne: ReturnType<typeof vi.fn>;
    findWithCompany: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  let socketGateway: { disconnectUser: ReturnType<typeof vi.fn> };
  let service: AuthService;

  beforeEach(() => {
    user = Object.assign(new User(), {
      id: 'user-1',
      role: 'user',
      companyId: 'company-a',
      company: Object.assign(new Company(), { id: 'company-a', active: true }),
      active: true,
      fcmTokens: [],
    });
    usersRepository = {
      findOne: vi.fn().mockImplementation(() => Promise.resolve(user)),
      findWithCompany: vi.fn().mockImplementation(() => Promise.resolve(user)),
      update: vi.fn().mockResolvedValue(undefined),
    };
    socketGateway = { disconnectUser: vi.fn() };
    const tokenService = new TokenService(new AuthenticationStorage(), {
      accessToken: { key, ttl: '15m' },
      refreshToken: { ttl: '30d' },
    });

    service = new AuthService(
      usersRepository as unknown as UsersRepository,
      tokenService,
      {} as EmailService,
      socketGateway as unknown as SocketGateway,
    );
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
