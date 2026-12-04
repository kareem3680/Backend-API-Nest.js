import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth.service.js';
import { User } from '../entities/user.entity.js';
import { Company } from '../entities/company.entity.js';
import { UsersRepository } from '../users/repository/users.repository.js';
import { EmailService } from '../../../shared/email/email.service.js';
import { SocketGateway } from '../../../shared/socket/socket.gateway.js';
import { sha256Hex } from '../../../common/utils/token-hash.util.js';

describe('AuthService tokens', () => {
  const secret = 'test-secret-that-is-at-least-32-bytes-long';
  let user: User;
  let usersRepository: {
    findOne: ReturnType<typeof vi.fn>;
    findWithCompany: ReturnType<typeof vi.fn>;
    updateRefreshToken: ReturnType<typeof vi.fn>;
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
      refreshToken: null,
      refreshTokenExpires: null,
    });
    usersRepository = {
      findOne: vi.fn().mockImplementation(() => Promise.resolve(user)),
      findWithCompany: vi.fn().mockImplementation(() => Promise.resolve(user)),
      updateRefreshToken: vi
        .fn()
        .mockImplementation((_id: string, hash: string, expires: Date) => {
          user.refreshToken = hash;
          user.refreshTokenExpires = expires;
          return Promise.resolve();
        }),
      update: vi.fn().mockResolvedValue(undefined),
    };
    socketGateway = { disconnectUser: vi.fn() };
    const config = new ConfigService({ JWT_SECRET: secret });

    service = new AuthService(
      usersRepository as unknown as UsersRepository,
      new JwtService({ secret }),
      {} as EmailService,
      config,
      socketGateway as unknown as SocketGateway,
    );
  });

  it('stores only a SHA-256 hash of the refresh token', async () => {
    const tokens = await service.issueTokens(user);

    expect(user.refreshToken).toBe(sha256Hex(tokens.refreshToken));
    expect(user.refreshTokenExpires!.getTime()).toBeGreaterThan(Date.now());
  });

  it('issues a new access token for a valid refresh token', async () => {
    const tokens = await service.issueTokens(user);

    const result = await service.refreshToken(tokens.refreshToken);

    expect(new JwtService({ secret }).verify(result.accessToken)).toMatchObject(
      { userId: 'user-1', type: 'access' },
    );
  });

  it('rejects an access token at the refresh endpoint', async () => {
    const tokens = await service.issueTokens(user);

    await expect(service.refreshToken(tokens.accessToken)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('rejects a refresh token that is no longer the stored one', async () => {
    const first = await service.issueTokens(user);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await service.issueTokens(user);

    await expect(service.refreshToken(first.refreshToken)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('rejects a refresh token past its stored expiry', async () => {
    const tokens = await service.issueTokens(user);
    user.refreshTokenExpires = new Date(Date.now() - 1000);

    await expect(service.refreshToken(tokens.refreshToken)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('revokes the refresh token and closes sockets on logout', async () => {
    await service.logout('user-1');

    expect(usersRepository.updateRefreshToken).toHaveBeenCalledWith(
      'user-1',
      null,
      null,
    );
    expect(socketGateway.disconnectUser).toHaveBeenCalledWith('user-1');
  });
});
