import { ForbiddenException } from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { UserManagementPolicy } from './policies/user-management.policy.js';
import { Repository } from 'typeorm';
import { UsersService, UserManagementRequester } from './users.service.js';
import { UsersRepository } from './repository/users.repository.js';
import { User } from '../entities/user.entity.js';
import { Company } from '../entities/company.entity.js';
import { EmailService } from '../../../shared/email/email.service.js';
import { SocketGateway } from '../../../shared/socket/socket.gateway.js';

// Runs the real policy, so these tests cover the rules the service enforces through it.
const policyBackedAuthorization = (): AuthorizationService => {
  const policy = new UserManagementPolicy();
  return {
    can: (
      _policy: unknown,
      ability: 'grantRole' | 'manage',
      ...args: never[]
    ) =>
      Promise.resolve((policy[ability] as (...a: never[]) => boolean)(...args)),
  } as unknown as AuthorizationService;
};

describe('UsersService account management rules', () => {
  let stored: Map<string, User>;
  let socketGateway: { disconnectUser: ReturnType<typeof vi.fn> };
  let tokenService: { revokeAll: ReturnType<typeof vi.fn> };
  let service: UsersService;

  const admin: UserManagementRequester = {
    id: 'admin-1',
    role: 'admin',
    companyId: null,
  };
  const superAdmin: UserManagementRequester = {
    id: 'root',
    role: 'super-admin',
    companyId: null,
  };

  const addUser = (id: string, role: User['role']): User => {
    const user = Object.assign(new User(), {
      id,
      role,
      active: true,
      companyId: role === 'user' ? 'company-a' : null,
    });
    stored.set(id, user);
    return user;
  };

  beforeEach(() => {
    stored = new Map();
    socketGateway = { disconnectUser: vi.fn() };
    tokenService = { revokeAll: vi.fn().mockResolvedValue(undefined) };
    const usersRepository = {
      findOne: vi.fn((id: string) => Promise.resolve(stored.get(id) ?? null)),
      findOneByCondition: vi.fn(),
      getRepository: () => ({ save: (user: User) => Promise.resolve(user) }),
    };

    service = new UsersService(
      usersRepository as unknown as UsersRepository,
      {} as EmailService,
      {} as Repository<Company>,
      socketGateway as unknown as SocketGateway,
      tokenService as unknown as TokenService,
      new PasswordHasher({ logN: 10 }),
      policyBackedAuthorization(),
    );
  });

  it('prevents an admin from granting the admin role', async () => {
    addUser('u1', 'user');

    await expect(
      service.updateUserRole('u1', { role: 'admin' }, admin),
    ).rejects.toThrow(ForbiddenException);
    expect(stored.get('u1')!.role).toBe('user');
  });

  it.each(['super-admin', 'admin'] as const)(
    'prevents an admin from changing or deactivating a %s',
    async (role) => {
      addUser('target', role);

      await expect(
        service.updateUserRole('target', { role: 'user' }, admin),
      ).rejects.toThrow(ForbiddenException);
      await expect(service.deactivateUser('target', admin)).rejects.toThrow(
        ForbiddenException,
      );
      expect(stored.get('target')!.active).toBe(true);
    },
  );

  it('prevents changing your own account from the dashboard', async () => {
    addUser('admin-1', 'admin');

    await expect(service.deactivateUser('admin-1', admin)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('lets an admin manage a regular user and ends their sessions on deactivation', async () => {
    addUser('u1', 'user');

    await service.deactivateUser('u1', admin);

    expect(stored.get('u1')!.active).toBe(false);
    expect(tokenService.revokeAll).toHaveBeenCalledWith('u1');
    expect(socketGateway.disconnectUser).toHaveBeenCalledWith('u1');
  });

  it('lets the super admin manage admins', async () => {
    addUser('a2', 'admin');

    await service.updateUserRole('a2', { role: 'user' }, superAdmin);

    expect(stored.get('a2')!.role).toBe('user');
  });

  it('refuses a tenant requester without company context', async () => {
    addUser('u1', 'user');

    await expect(service.getUser('u1', 'user', undefined)).rejects.toThrow(
      ForbiddenException,
    );
  });
});
