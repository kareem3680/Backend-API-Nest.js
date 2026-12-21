import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { EntityManager, FindOperator, Repository } from 'typeorm';
import { PasswordHasher } from '@nestjs/authentication';
import { Outbox } from '@nestjs/outbox';
import { PasswordService } from './password.service.js';
import { User } from '../entities/user.entity.js';
import { Company } from '../entities/company.entity.js';
import { PasswordResetCode } from '../entities/password-reset-code.entity.js';
import { PasswordResetRequest } from '../entities/password-reset-request.entity.js';
import { AuthService } from '../auth/auth.service.js';
import { CacheService } from '../../../shared/cache/cache.service.js';
import { SocketGateway } from '../../../shared/socket/socket.gateway.js';
import { sha256Hex } from '../../../common/utils/token-hash.util.js';
import { RESET_CODE_REQUESTED } from './consumers/reset-code-email.consumer.js';
import { resetAttemptsKey } from './password.constants.js';

type Row = Record<string, unknown>;

const comparable = (value: unknown) =>
  value instanceof Date ? value.getTime() : value;

// Enough of TypeORM's where semantics for the conditions the service writes.
const matches = (row: Row, where: Row) =>
  Object.entries(where).every(([key, expected]) => {
    const actual = comparable(row[key]);
    if (expected instanceof FindOperator) {
      const bound = comparable(expected.value) as number;
      switch (expected.type) {
        case 'moreThan':
          return (actual as number) > bound;
        case 'lessThanOrEqual':
          return (actual as number) <= bound;
        default:
          throw new Error(`Unsupported operator ${expected.type}`);
      }
    }
    return actual === comparable(expected);
  });

const copy = (pending: PasswordResetCode): PasswordResetCode =>
  Object.assign(new PasswordResetCode(), pending);

describe('PasswordService reset flow', () => {
  let users: Map<string, User>;
  let codes: Map<string, PasswordResetCode>;
  let requests: PasswordResetRequest[];
  let counters: Map<string, number>;
  let cacheService: Record<
    'incrementOrFail' | 'deleteCounter',
    ReturnType<typeof vi.fn>
  >;
  let outbox: Record<'add' | 'notify', ReturnType<typeof vi.fn>>;
  let resetCodes: Record<
    'existsBy' | 'findOneBy' | 'update' | 'delete',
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

  const pendingCode = (
    user: User,
    code: string,
    overrides: Partial<PasswordResetCode> = {},
  ): PasswordResetCode => {
    const pending = Object.assign(new PasswordResetCode(), {
      userId: user.id,
      codeHash: sha256Hex(code),
      expiresAt: new Date(Date.now() + 60_000),
      verified: false,
      ...overrides,
    });
    codes.set(user.id, pending);
    return pending;
  };

  const requested = (user: User, ...times: Date[]) =>
    requests.push(
      ...times.map((requestedAt) =>
        Object.assign(new PasswordResetRequest(), {
          userId: user.id,
          requestedAt,
        }),
      ),
    );

  const deleteCodes = (where: Row) => {
    let affected = 0;
    for (const [userId, pending] of codes) {
      if (matches(pending as unknown as Row, where)) {
        codes.delete(userId);
        affected++;
      }
    }
    return Promise.resolve({ affected });
  };

  beforeEach(() => {
    users = new Map();
    codes = new Map();
    requests = [];
    counters = new Map();
    outbox = { add: vi.fn(), notify: vi.fn() };

    const byId = (id: string) =>
      [...users.values()].find((user) => user.id === id) ?? null;
    const manager = {
      findOne: vi.fn((_entity: unknown, { where }: { where: { id: string } }) =>
        Promise.resolve(byId(where.id)),
      ),
      find: vi.fn((_entity: unknown, { where }: { where: Row }) =>
        Promise.resolve(
          requests.filter((request) =>
            matches(request as unknown as Row, where),
          ),
        ),
      ),
      insert: vi.fn((_entity: unknown, row: PasswordResetRequest) => {
        requests.push(row);
        return Promise.resolve();
      }),
      delete: vi.fn((entity: unknown, where: Row) => {
        if (entity === PasswordResetCode) {
          return deleteCodes(where);
        }
        const before = requests.length;
        requests = requests.filter(
          (request) => !matches(request as unknown as Row, where),
        );
        return Promise.resolve({ affected: before - requests.length });
      }),
      update: vi.fn(
        (_entity: unknown, { id }: { id: string }, values: Partial<User>) => {
          Object.assign(byId(id)!, values);
          return Promise.resolve({ affected: 1 });
        },
      ),
    };
    const userRepository = {
      manager: {
        transaction: (work: (tx: typeof manager) => Promise<unknown>) =>
          work(manager),
      },
      findOne: vi.fn(({ where }: { where: { email: string } }) =>
        Promise.resolve(users.get(where.email) ?? null),
      ),
    };
    resetCodes = {
      existsBy: vi.fn(({ userId }: { userId: string }) =>
        Promise.resolve(codes.has(userId)),
      ),
      findOneBy: vi.fn(({ userId }: { userId: string }) => {
        const pending = codes.get(userId);
        return Promise.resolve(pending ? copy(pending) : null);
      }),
      update: vi.fn((where: Row, values: Partial<PasswordResetCode>) => {
        let affected = 0;
        for (const pending of codes.values()) {
          if (matches(pending as unknown as Row, where)) {
            Object.assign(pending, values);
            affected++;
          }
        }
        return Promise.resolve({ affected });
      }),
      delete: vi.fn(deleteCodes),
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
      resetCodes as unknown as Repository<PasswordResetCode>,
      outbox as unknown as Outbox<EntityManager>,
      cacheService as unknown as CacheService,
      { disconnectUser: vi.fn() } as unknown as SocketGateway,
      authService as unknown as AuthService,
      new PasswordHasher({ logN: 10 }),
    );
  });

  it('answers unknown emails without queuing anything', async () => {
    await expect(
      service.sendResetCode('nobody@example.com'),
    ).resolves.toBeUndefined();
    await expect(
      service.resendResetCode('nobody@example.com'),
    ).resolves.toBeUndefined();
    expect(outbox.add).not.toHaveBeenCalled();
  });

  it('queues the email with no code in the message, and records the request', async () => {
    const user = addUser('a@example.com');

    await service.sendResetCode('a@example.com', 'ar');

    expect(outbox.add).toHaveBeenCalledWith(expect.anything(), {
      topic: RESET_CODE_REQUESTED,
      payload: { userId: user.id, resent: false, locale: 'ar' },
      key: `password-reset:${user.id}`,
    });
    expect(outbox.notify).toHaveBeenCalled();
    expect(codes.size).toBe(0);
    expect(requests).toHaveLength(1);
    expect(requests[0].requestedAt).toBeInstanceOf(Date);
  });

  it('drops requests older than an hour when recording a new one', async () => {
    const user = addUser('a@example.com');
    requested(user, new Date(Date.now() - 2 * 60 * 60_000));

    await service.sendResetCode('a@example.com');

    expect(requests).toHaveLength(1);
    expect(Date.now() - requests[0].requestedAt.getTime()).toBeLessThan(60_000);
  });

  it('resends only while a code is pending', async () => {
    const user = addUser('a@example.com');
    await service.resendResetCode('a@example.com');
    expect(outbox.add).not.toHaveBeenCalled();

    pendingCode(user, '123456');
    requested(user, new Date(Date.now() - 5 * 60_000));
    await service.resendResetCode('a@example.com', 'fr-FR');

    expect(outbox.add).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        payload: { userId: user.id, resent: true, locale: 'en' },
      }),
    );
  });

  it('queues nothing after 5 requests in an hour', async () => {
    const user = addUser('a@example.com');
    const start = Date.now() - 50 * 60_000;
    requested(
      user,
      ...Array.from({ length: 5 }, (_, i) => new Date(start + i * 60_000)),
    );

    await service.sendResetCode('a@example.com');

    expect(outbox.add).not.toHaveBeenCalled();
  });

  it('ignores a second request inside the cooldown', async () => {
    requested(addUser('a@example.com'), new Date());

    await service.sendResetCode('a@example.com');

    expect(outbox.add).not.toHaveBeenCalled();
  });

  it("does not verify another user's code", async () => {
    const victim = addUser('victim@example.com');
    const other = addUser('other@example.com');
    const otherCode = pendingCode(other, '123456');

    await expect(
      service.verifyResetCode('victim@example.com', '123456'),
    ).rejects.toThrow(UnauthorizedException);
    expect(codes.has(victim.id)).toBe(false);
    expect(otherCode.verified).toBe(false);
  });

  it('invalidates the code after 5 wrong attempts', async () => {
    const user = addUser('a@example.com');
    pendingCode(user, '123456');

    for (let i = 0; i < 5; i++) {
      await expect(
        service.verifyResetCode('a@example.com', '000000'),
      ).rejects.toThrow(UnauthorizedException);
    }

    expect(codes.has(user.id)).toBe(false);
    await expect(
      service.verifyResetCode('a@example.com', '123456'),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('accepts no code after 5 concurrent attempts, the right one included', async () => {
    const user = addUser('a@example.com');
    pendingCode(user, '123456');

    const results = await Promise.allSettled([
      ...Array.from({ length: 5 }, () =>
        service.verifyResetCode('a@example.com', '000000'),
      ),
      service.verifyResetCode('a@example.com', '123456'),
    ]);

    expect(results.every((result) => result.status === 'rejected')).toBe(true);
    expect(codes.get(user.id)?.verified).not.toBe(true);
  });

  it('checks no code while the attempt counter is unavailable', async () => {
    const user = addUser('a@example.com');
    const pending = pendingCode(user, '123456');
    cacheService.incrementOrFail.mockRejectedValue(new Error('Redis down'));

    await expect(
      service.verifyResetCode('a@example.com', '123456'),
    ).rejects.toThrow('Redis down');
    expect(pending.verified).toBe(false);
  });

  it('verifies the right code for the right email', async () => {
    const user = addUser('a@example.com');
    const pending = pendingCode(user, '123456');

    await service.verifyResetCode('a@example.com', '123456');

    expect(pending.verified).toBe(true);
  });

  it('does not verify a code issued while the old one was being checked', async () => {
    const user = addUser('a@example.com');
    pendingCode(user, '123456');
    resetCodes.findOneBy.mockImplementationOnce(() => {
      const read = copy(codes.get(user.id)!);
      // The consumer issues a new code between the read and the write.
      pendingCode(user, '654321');
      return Promise.resolve(read);
    });

    await expect(
      service.verifyResetCode('a@example.com', '123456'),
    ).rejects.toThrow(UnauthorizedException);
    expect(codes.get(user.id)).toMatchObject({
      codeHash: sha256Hex('654321'),
      verified: false,
    });
  });

  it('keeps a code issued meanwhile when the old one is invalidated', async () => {
    const user = addUser('a@example.com');
    pendingCode(user, '123456');
    counters.set(resetAttemptsKey(user.id), 4);
    resetCodes.findOneBy.mockImplementationOnce(() => {
      const read = copy(codes.get(user.id)!);
      pendingCode(user, '654321');
      return Promise.resolve(read);
    });

    await expect(
      service.verifyResetCode('a@example.com', '000000'),
    ).rejects.toThrow(UnauthorizedException);
    expect(codes.get(user.id)?.codeHash).toBe(sha256Hex('654321'));
  });

  it('refuses a reset without verification', async () => {
    pendingCode(addUser('a@example.com'), '123456');

    await expect(
      service.resetPassword('a@example.com', 'newPass1', 'newPass1'),
    ).rejects.toThrow(BadRequestException);
  });

  it('refuses a reset once the verified code has expired', async () => {
    pendingCode(addUser('a@example.com'), '123456', {
      verified: true,
      expiresAt: new Date(Date.now() - 1000),
    });

    await expect(
      service.resetPassword('a@example.com', 'newPass1', 'newPass1'),
    ).rejects.toThrow(BadRequestException);
  });

  it('refuses a reset when a new code replaced the verified one', async () => {
    const user = addUser('a@example.com');
    pendingCode(user, '123456', { verified: true });
    resetCodes.findOneBy.mockImplementationOnce(() => {
      const read = copy(codes.get(user.id)!);
      pendingCode(user, '654321');
      return Promise.resolve(read);
    });

    await expect(
      service.resetPassword('a@example.com', 'newPass1', 'newPass1'),
    ).rejects.toThrow(BadRequestException);
    expect(user.changedPasswordAt).toBeUndefined();
    expect(codes.get(user.id)?.codeHash).toBe(sha256Hex('654321'));
  });

  it('resets a verified password and consumes the code', async () => {
    const user = addUser('a@example.com');
    pendingCode(user, '123456', { verified: true });

    await service.resetPassword('a@example.com', 'newPass1', 'newPass1');

    expect(codes.has(user.id)).toBe(false);
    expect(user.changedPasswordAt).toBeInstanceOf(Date);
    expect(user.password).toMatch(/^\$scrypt\$/);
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
    it('answers like an unknown email and queues nothing', async () => {
      const user = addUser('a@example.com', state);
      pendingCode(user, '123456');

      await expect(
        service.sendResetCode('a@example.com'),
      ).resolves.toBeUndefined();
      await expect(
        service.resendResetCode('a@example.com'),
      ).resolves.toBeUndefined();

      expect(outbox.add).not.toHaveBeenCalled();
      expect(requests).toHaveLength(0);
    });

    it('refuses a code issued before, and a reset with a code verified before', async () => {
      const user = addUser('a@example.com', state);
      pendingCode(user, '123456');

      await expect(
        service.verifyResetCode('a@example.com', '123456'),
      ).rejects.toThrow(UnauthorizedException);
      expect(codes.get(user.id)!.verified).toBe(false);

      pendingCode(user, '123456', { verified: true });
      await expect(
        service.resetPassword('a@example.com', 'newPassw0rd', 'newPassw0rd'),
      ).rejects.toThrow(BadRequestException);
      expect(user.password).toBeUndefined();
      expect(codes.has(user.id)).toBe(true);
    });
  });
});
