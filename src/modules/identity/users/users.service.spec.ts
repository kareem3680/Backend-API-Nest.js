import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { UserManagementPolicy } from './policies/user-management.policy.js';
import { Repository } from 'typeorm';
import { UsersService, UserManagementRequester } from './users.service.js';
import { UsersRepository } from './repository/users.repository.js';
import { User } from '../entities/user.entity.js';
import { Company } from '../entities/company.entity.js';
import { Outbox } from '@nestjs/outbox';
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
  let deactivate: ReturnType<typeof vi.fn>;
  let changeRoleAndCompany: ReturnType<typeof vi.fn>;
  let update: ReturnType<typeof vi.fn>;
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
    deactivate = vi.fn((id: string) => {
      stored.get(id)!.active = false;
      return Promise.resolve();
    });
    changeRoleAndCompany = vi.fn(
      (id: string, role: User['role'], companyId: string | null) =>
        Promise.resolve(
          Object.assign(stored.get(id)!, {
            role,
            companyId,
            jobId: companyId ? 7 : null,
          }),
        ),
    );
    update = vi.fn((id: string, data: Partial<User>) =>
      Promise.resolve(Object.assign(stored.get(id)!, data)),
    );
    const usersRepository = {
      findOne: vi.fn((id: string) => Promise.resolve(stored.get(id) ?? null)),
      findOneByCondition: vi.fn(),
      deactivate,
      changeRoleAndCompany,
      update,
    };

    service = new UsersService(
      usersRepository as unknown as UsersRepository,
      {} as Outbox,
      {} as Repository<Company>,
      socketGateway as unknown as SocketGateway,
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

  it('never lets the super admin lock itself out', async () => {
    addUser('root', 'super-admin');

    await expect(service.deactivateUser('root', superAdmin)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(
      service.updateUserRole('root', { role: 'user' }, superAdmin),
    ).rejects.toThrow(ForbiddenException);
    expect(stored.get('root')).toMatchObject({
      role: 'super-admin',
      active: true,
    });
  });

  it('lets an admin manage a regular user and ends their sessions on deactivation', async () => {
    addUser('u1', 'user');

    await service.deactivateUser('u1', admin);

    expect(stored.get('u1')!.active).toBe(false);
    expect(deactivate).toHaveBeenCalledWith('u1');
    expect(socketGateway.disconnectUser).toHaveBeenCalledWith('u1');
  });

  it('reconnects the sockets of a user whose role changes, so they leave the old role room', async () => {
    addUser('a2', 'admin');

    await service.updateUserRole('a2', { role: 'admin' }, superAdmin);
    expect(socketGateway.disconnectUser).not.toHaveBeenCalled();

    await service.updateUserRole(
      'a2',
      { role: 'user', companyId: 'company-b' },
      superAdmin,
    );
    expect(socketGateway.disconnectUser).toHaveBeenCalledWith('a2');
  });

  it('writes only the position when the role stays, so a concurrent role change is kept', async () => {
    addUser('u1', 'user');

    await service.updateUserRole(
      'u1',
      { role: 'user', position: 'Lead' },
      admin,
    );

    expect(update).toHaveBeenCalledExactlyOnceWith('u1', { position: 'Lead' });
  });

  it('lets the super admin move an admin into a company, which it then belongs to', async () => {
    addUser('a2', 'admin');

    await service.updateUserRole(
      'a2',
      { role: 'user', companyId: 'company-b' },
      superAdmin,
    );

    expect(changeRoleAndCompany).toHaveBeenCalledWith(
      'a2',
      'user',
      'company-b',
      undefined,
    );
    expect(stored.get('a2')).toMatchObject({
      role: 'user',
      companyId: 'company-b',
    });
  });

  it('refuses to move an admin into a company role without a company', async () => {
    addUser('a2', 'admin');

    await expect(
      service.updateUserRole('a2', { role: 'user' }, superAdmin),
    ).rejects.toThrow(BadRequestException);
    expect(stored.get('a2')).toMatchObject({ role: 'admin', companyId: null });
  });

  it('takes a promoted user out of their company', async () => {
    addUser('u1', 'user');

    await service.updateUserRole('u1', { role: 'admin' }, superAdmin);

    expect(changeRoleAndCompany).toHaveBeenCalledWith(
      'u1',
      'admin',
      null,
      undefined,
    );
    expect(stored.get('u1')).toMatchObject({
      role: 'admin',
      companyId: null,
      jobId: null,
    });
  });

  it.each([
    ['a user staying in a company role', 'user', 'user'],
    ['an account promoted to a global role', 'user', 'admin'],
    ['an admin keeping a global role', 'admin', 'admin'],
  ] as const)('refuses a company id for %s', async (_, from, to) => {
    addUser('t1', from);

    await expect(
      service.updateUserRole(
        't1',
        { role: to, companyId: 'company-b' },
        superAdmin,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(changeRoleAndCompany).not.toHaveBeenCalled();
    expect(stored.get('t1')!.role).toBe(from);
  });

  it('refuses a tenant requester without company context', async () => {
    addUser('u1', 'user');

    await expect(service.getUser('u1', 'user', undefined)).rejects.toThrow(
      ForbiddenException,
    );
  });
});
