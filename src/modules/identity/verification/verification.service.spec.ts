import { EntityManager, FindOperator, Repository } from 'typeorm';
import { Outbox } from '@nestjs/outbox';
import { VerificationService } from './verification.service.js';
import { User } from '../entities/user.entity.js';
import { VerificationCode } from '../entities/verification-code.entity.js';
import { VerificationRequest } from '../entities/verification-request.entity.js';
import { CacheService } from '../../../shared/cache/cache.service.js';
import { ConfigService } from '@nestjs/config';
import {
  hmacSha256Hex,
  sha256Hex,
} from '../../../common/utils/token-hash.util.js';
import {
  verificationAttemptsKey,
  type VerificationPurpose,
} from './verification.constants.js';

type Row = Record<string, unknown>;

const comparable = (value: unknown) =>
  value instanceof Date ? value.getTime() : value;

// Enough of TypeORM's where semantics for the conditions the service writes.
const matchesOperator = (
  actual: unknown,
  operator: FindOperator<unknown>,
): boolean => {
  switch (operator.type) {
    case 'moreThan':
      return (actual as number) > (comparable(operator.value) as number);
    case 'lessThanOrEqual':
      return (actual as number) <= (comparable(operator.value) as number);
    case 'isNull':
      return actual === null || actual === undefined;
    case 'not':
      return !matchesOperator(actual, operator.child!);
    default:
      throw new Error(`Unsupported operator ${operator.type}`);
  }
};
const matches = (row: Row, where: Row) =>
  Object.entries(where).every(([key, expected]) => {
    const actual = comparable(row[key]);
    return expected instanceof FindOperator
      ? matchesOperator(actual, expected)
      : actual === comparable(expected);
  });

const RESET: VerificationPurpose = 'password-reset';
const EMAIL: VerificationPurpose = 'email-change';
const USER = 'user-1';
const message = { topic: 't', payload: {} };
const KEY = 'an-otp-key-that-is-longer-than-32-bytes';
const configWith = (values: Record<string, string>) =>
  ({ get: (key: string) => values[key] }) as unknown as ConfigService;
const codeHash = (
  code: string,
  purpose: VerificationPurpose = RESET,
  userId = USER,
  key = KEY,
) => hmacSha256Hex(key, JSON.stringify([userId, purpose, code]));

describe('VerificationService', () => {
  let codes: VerificationCode[];
  let requests: VerificationRequest[];
  let counters: Map<string, number>;
  let cacheService: Record<
    'incrementOrFail' | 'deleteCounter',
    ReturnType<typeof vi.fn>
  >;
  let outbox: Record<'add' | 'notify', ReturnType<typeof vi.fn>>;
  let repo: Record<string, unknown>;
  let manager: Record<string, ReturnType<typeof vi.fn>>;
  let service: VerificationService;

  const pending = (
    purpose: VerificationPurpose,
    code: string,
    overrides: Partial<VerificationCode> = {},
  ): VerificationCode => {
    codes = codes.filter(
      (row) => !(row.userId === USER && row.purpose === purpose),
    );
    const row = Object.assign(new VerificationCode(), {
      userId: USER,
      purpose,
      codeHash: codeHash(code, purpose),
      expiresAt: new Date(Date.now() + 60_000),
      tokenHash: null,
      tokenExpiresAt: null,
      newEmail: null,
      ...overrides,
    });
    codes.push(row);
    return row;
  };
  const rowOf = (purpose: VerificationPurpose) =>
    codes.find((row) => row.userId === USER && row.purpose === purpose);

  const requested = (purpose: VerificationPurpose, ...times: Date[]) =>
    requests.push(
      ...times.map((requestedAt) =>
        Object.assign(new VerificationRequest(), {
          userId: USER,
          purpose,
          requestedAt,
        }),
      ),
    );

  const deleteWhere = (where: Row) => {
    const removed = codes.filter((row) =>
      matches(row as unknown as Row, where),
    );
    codes = codes.filter((row) => !removed.includes(row));
    return removed;
  };
  const updateWhere = (where: Row, values: Partial<VerificationCode>) => {
    const updated = codes.filter((row) =>
      matches(row as unknown as Row, where),
    );
    updated.forEach((row) => Object.assign(row, values));
    return updated;
  };
  const raw = (rows: VerificationCode[]) => ({
    raw: rows.map((row) => ({ new_email: row.newEmail })),
  });

  // createQueryBuilder().update(..).set(..).where(..) and .delete().from(..).where(..), with returning.
  const queryBuilder = () => {
    let values: Partial<VerificationCode> | undefined;
    let where: Row = {};
    const qb = {
      update: () => qb,
      delete: () => qb,
      from: () => qb,
      set: (v: Partial<VerificationCode>) => ((values = v), qb),
      where: (w: Row) => ((where = w), qb),
      returning: () => qb,
      execute: () =>
        Promise.resolve(
          raw(values ? updateWhere(where, values) : deleteWhere(where)),
        ),
    };
    return qb;
  };

  beforeEach(() => {
    codes = [];
    requests = [];
    counters = new Map();
    outbox = { add: vi.fn(), notify: vi.fn() };

    manager = {
      findOne: vi.fn(() => Promise.resolve(new User())),
      find: vi.fn((_entity: unknown, { where }: { where: Row }) =>
        Promise.resolve(
          requests.filter((request) =>
            matches(request as unknown as Row, where),
          ),
        ),
      ),
      insert: vi.fn((_entity: unknown, row: VerificationRequest) => {
        requests.push(row);
        return Promise.resolve();
      }),
      // As in Postgres: on conflict only the columns given are overwritten.
      upsert: vi.fn((_entity: unknown, row: VerificationCode) => {
        const given = Object.fromEntries(
          Object.entries(row).filter(([, value]) => value !== undefined),
        );
        const existing = rowOf(row.purpose);
        if (existing) {
          Object.assign(existing, given);
        } else {
          pending(row.purpose, '', given);
        }
        return Promise.resolve();
      }),
      delete: vi.fn((entity: unknown, where: Row) => {
        if (entity === VerificationCode) {
          return Promise.resolve({ affected: deleteWhere(where).length });
        }
        const before = requests.length;
        requests = requests.filter(
          (request) => !matches(request as unknown as Row, where),
        );
        return Promise.resolve({ affected: before - requests.length });
      }),
      createQueryBuilder: vi.fn(queryBuilder),
    };
    repo = {
      manager: {
        transaction: (work: (tx: typeof manager) => Promise<unknown>) =>
          work(manager),
      },
      existsBy: vi.fn((where: Row) =>
        Promise.resolve(
          codes.some((row) => matches(row as unknown as Row, where)),
        ),
      ),
      findOneBy: vi.fn((where: Row) => {
        const row = codes.find((r) => matches(r as unknown as Row, where));
        return Promise.resolve(
          row ? Object.assign(new VerificationCode(), row) : null,
        );
      }),
      update: vi.fn((where: Row, values: Partial<VerificationCode>) =>
        Promise.resolve({ affected: updateWhere(where, values).length }),
      ),
      delete: vi.fn((where: Row) =>
        Promise.resolve({ affected: deleteWhere(where).length }),
      ),
      createQueryBuilder: vi.fn(queryBuilder),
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

    service = new VerificationService(
      repo as unknown as Repository<VerificationCode>,
      outbox as unknown as Outbox<EntityManager>,
      cacheService as unknown as CacheService,
      configWith({ OTP_HMAC_SECRET: KEY }),
    );
  });

  // A verified code: returns the token it issued.
  const verified = async (purpose: VerificationPurpose) => {
    pending(purpose, '123456');
    return (await service.verifyCode(USER, purpose, '123456'))!;
  };

  describe('requests', () => {
    it('queues the message, records the request and opens a pending row with no code', async () => {
      await expect(
        service.request(USER, EMAIL, message, 'new@example.com'),
      ).resolves.toBe(true);

      expect(outbox.add).toHaveBeenCalledWith(manager, message);
      expect(outbox.notify).toHaveBeenCalled();
      expect(requests).toHaveLength(1);
      expect(rowOf(EMAIL)).toMatchObject({
        codeHash: null,
        tokenHash: null,
        newEmail: 'new@example.com',
      });
    });

    it('replaces a verified email-change token, whose new address changes with the request', async () => {
      await verified(EMAIL);

      await service.request(USER, EMAIL, message, 'other@example.com');

      expect(rowOf(EMAIL)).toMatchObject({
        codeHash: null,
        tokenHash: null,
        tokenExpiresAt: null,
        newEmail: 'other@example.com',
      });
    });

    it('keeps a verified password-reset token and replaces only the code', async () => {
      const token = await verified(RESET);
      const tokenRow = { ...rowOf(RESET) };

      await service.request(USER, RESET, message);

      expect(rowOf(RESET)).toMatchObject({
        codeHash: null,
        tokenHash: tokenRow.tokenHash,
        tokenExpiresAt: tokenRow.tokenExpiresAt,
      });
      expect(token).toBeTruthy();
    });

    it('drops requests older than an hour when recording a new one', async () => {
      requested(RESET, new Date(Date.now() - 2 * 60 * 60_000));

      await service.request(USER, RESET, message);

      expect(requests).toHaveLength(1);
      expect(Date.now() - requests[0].requestedAt.getTime()).toBeLessThan(
        60_000,
      );
    });

    it('queues nothing after 5 requests in an hour, or inside the cooldown', async () => {
      const start = Date.now() - 50 * 60_000;
      requested(
        RESET,
        ...Array.from({ length: 5 }, (_, i) => new Date(start + i * 60_000)),
      );
      requested(EMAIL, new Date());

      await expect(service.request(USER, RESET, message)).resolves.toBe(false);
      await expect(service.request(USER, EMAIL, message)).resolves.toBe(false);
      expect(outbox.add).not.toHaveBeenCalled();
      expect(codes).toHaveLength(0);
    });

    it('throttles each purpose on its own', async () => {
      requested(RESET, new Date());

      await expect(service.request(USER, EMAIL, message)).resolves.toBe(true);
    });
  });

  describe('codes', () => {
    it('issues a code into the pending row and returns its new email', async () => {
      pending(EMAIL, '', { codeHash: null, newEmail: 'new@example.com' });
      counters.set(verificationAttemptsKey(EMAIL, USER), 3);

      const issued = await service.issueCode(USER, EMAIL);

      expect(issued).toEqual({
        code: expect.stringMatching(/^\d{6}$/),
        newEmail: 'new@example.com',
      });
      expect(rowOf(EMAIL)?.codeHash).toBe(codeHash(issued!.code, EMAIL));
      expect(counters.has(verificationAttemptsKey(EMAIL, USER))).toBe(false);
    });

    it('issues nothing once the request was invalidated', async () => {
      await expect(service.issueCode(USER, RESET)).resolves.toBeNull();
    });

    it('verifies the right code into a token stored only as a hash', async () => {
      const token = await verified(RESET);

      expect(token).toMatch(/^[\w-]{43}$/);
      expect(rowOf(RESET)?.tokenHash).toBe(sha256Hex(`${RESET}:${token}`));
      expect(rowOf(RESET)?.codeHash).toBeNull();
      expect(rowOf(RESET)?.tokenExpiresAt?.getTime()).toBeGreaterThan(
        Date.now(),
      );
    });

    it('verifies a code once', async () => {
      await verified(RESET);

      await expect(
        service.verifyCode(USER, RESET, '123456'),
      ).resolves.toBeNull();
    });

    it('does not verify a code of the other purpose', async () => {
      pending(RESET, '123456');

      await expect(
        service.verifyCode(USER, EMAIL, '123456'),
      ).resolves.toBeNull();
    });

    it('refuses an expired code, and a pending request whose code is not sent yet', async () => {
      pending(RESET, '123456', { expiresAt: new Date(Date.now() - 1000) });
      await expect(
        service.verifyCode(USER, RESET, '123456'),
      ).resolves.toBeNull();

      pending(EMAIL, '', { codeHash: null });
      await expect(
        service.verifyCode(USER, EMAIL, '123456'),
      ).resolves.toBeNull();
    });

    it('invalidates the code after 5 wrong attempts', async () => {
      pending(RESET, '123456');

      for (let i = 0; i < 5; i++) {
        await expect(
          service.verifyCode(USER, RESET, '000000'),
        ).resolves.toBeNull();
      }

      expect(rowOf(RESET)).toBeUndefined();
      await expect(
        service.verifyCode(USER, RESET, '123456'),
      ).resolves.toBeNull();
    });

    it('accepts no code after 5 concurrent attempts, the right one included', async () => {
      pending(RESET, '123456');

      const results = await Promise.all([
        ...Array.from({ length: 5 }, () =>
          service.verifyCode(USER, RESET, '000000'),
        ),
        service.verifyCode(USER, RESET, '123456'),
      ]);

      expect(results.every((token) => token === null)).toBe(true);
      expect(rowOf(RESET)?.tokenHash ?? null).toBeNull();
    });

    it('checks no code while the attempt counter is unavailable', async () => {
      pending(RESET, '123456');
      cacheService.incrementOrFail.mockRejectedValue(new Error('Redis down'));

      await expect(service.verifyCode(USER, RESET, '123456')).rejects.toThrow(
        'Redis down',
      );
      expect(rowOf(RESET)?.tokenHash).toBeNull();
    });

    it('does not verify a code replaced while it was being checked', async () => {
      pending(RESET, '123456');
      (repo.findOneBy as ReturnType<typeof vi.fn>).mockImplementationOnce(
        () => {
          const read = Object.assign(new VerificationCode(), rowOf(RESET));
          // The consumer issues a new code between the read and the write.
          pending(RESET, '654321');
          return Promise.resolve(read);
        },
      );

      await expect(
        service.verifyCode(USER, RESET, '123456'),
      ).resolves.toBeNull();
      expect(rowOf(RESET)).toMatchObject({
        codeHash: codeHash('654321'),
        tokenHash: null,
      });
    });

    it('keeps a code issued meanwhile when the old one is invalidated', async () => {
      pending(RESET, '123456');
      counters.set(verificationAttemptsKey(RESET, USER), 4);
      (repo.findOneBy as ReturnType<typeof vi.fn>).mockImplementationOnce(
        () => {
          const read = Object.assign(new VerificationCode(), rowOf(RESET));
          pending(RESET, '654321');
          return Promise.resolve(read);
        },
      );

      await expect(
        service.verifyCode(USER, RESET, '000000'),
      ).resolves.toBeNull();
      expect(rowOf(RESET)?.codeHash).toBe(codeHash('654321'));
    });
  });

  describe('code hashing', () => {
    it('keys the code with the secret, the user and the purpose', async () => {
      pending(EMAIL, '', { codeHash: null });
      const issued = await service.issueCode(USER, EMAIL);

      const stored = rowOf(EMAIL)!.codeHash;
      expect(stored).toBe(codeHash(issued!.code, EMAIL));
      expect(stored).not.toBe(sha256Hex(issued!.code));
      expect(stored).not.toBe(codeHash(issued!.code, EMAIL, 'user-2'));
      expect(stored).not.toBe(codeHash(issued!.code, RESET));
      expect(stored).not.toBe(
        codeHash(
          issued!.code,
          EMAIL,
          USER,
          'another-key-that-is-longer-than-32-bytes',
        ),
      );
    });

    it.each([
      ['another user', codeHash('123456', RESET, 'user-2')],
      ['the other purpose', codeHash('123456', EMAIL)],
      [
        'another secret',
        codeHash(
          '123456',
          RESET,
          USER,
          'another-key-that-is-longer-than-32-bytes',
        ),
      ],
      ['a plain SHA-256', sha256Hex('123456')],
    ])('does not verify a code hashed for %s', async (_, stored) => {
      pending(RESET, '', { codeHash: stored });

      await expect(
        service.verifyCode(USER, RESET, '123456'),
      ).resolves.toBeNull();
    });

    it.each([
      ['missing', {}],
      ['shorter than 32 bytes', { OTP_HMAC_SECRET: 'short' }],
      ['the JWT secret', { OTP_HMAC_SECRET: KEY, JWT_SECRET: KEY }],
    ])('refuses to start when the secret is %s', (_, values) => {
      expect(
        () =>
          new VerificationService(
            repo as unknown as Repository<VerificationCode>,
            outbox as unknown as Outbox<EntityManager>,
            cacheService as unknown as CacheService,
            configWith(values),
          ),
      ).toThrow(/OTP_HMAC_SECRET/);
    });
  });

  describe('tokens', () => {
    const consume = (purpose: VerificationPurpose, token: string) =>
      service.consumeToken(
        manager as unknown as EntityManager,
        USER,
        purpose,
        token,
      );

    it('spends a token once and returns its new email', async () => {
      pending(EMAIL, '123456', { newEmail: 'new@example.com' });
      const token = (await service.verifyCode(USER, EMAIL, '123456'))!;

      await expect(consume(EMAIL, token)).resolves.toEqual({
        newEmail: 'new@example.com',
      });
      await expect(consume(EMAIL, token)).resolves.toBeNull();
    });

    it('lets one of two concurrent uses through', async () => {
      const token = await verified(RESET);

      const results = await Promise.all([
        consume(RESET, token),
        consume(RESET, token),
      ]);

      expect(results.filter(Boolean)).toHaveLength(1);
    });

    it('never authorizes the other purpose', async () => {
      const resetToken = await verified(RESET);
      const emailToken = await verified(EMAIL);

      await expect(consume(EMAIL, resetToken)).resolves.toBeNull();
      await expect(consume(RESET, emailToken)).resolves.toBeNull();
      expect(rowOf(RESET)?.tokenHash).not.toBeNull();
      expect(rowOf(EMAIL)?.tokenHash).not.toBeNull();
    });

    it('refuses an expired token, and a token taken for a code', async () => {
      const token = await verified(RESET);
      rowOf(RESET)!.tokenExpiresAt = new Date(Date.now() - 1000);

      await expect(consume(RESET, token)).resolves.toBeNull();
      await expect(consume(RESET, '123456')).resolves.toBeNull();
    });

    it('invalidates every code and token of the user, a newer reset code next to a token included', async () => {
      const resetToken = await verified(RESET);
      await service.request(USER, RESET, message);
      await service.issueCode(USER, RESET);

      await service.invalidateAll(manager as unknown as EntityManager, USER);

      expect(codes).toHaveLength(0);
      await expect(consume(RESET, resetToken)).resolves.toBeNull();
    });

    it('invalidates every code and token of the user', async () => {
      const token = await verified(RESET);
      pending(EMAIL, '654321');

      await service.invalidateAll(manager as unknown as EntityManager, USER);

      expect(codes).toHaveLength(0);
      await expect(consume(RESET, token)).resolves.toBeNull();
    });
  });

  describe('a verified password-reset token next to a newer code', () => {
    const consume = (purpose: VerificationPurpose, token: string) =>
      service.consumeToken(
        manager as unknown as EntityManager,
        USER,
        purpose,
        token,
      );
    // A verified token, then a new request whose code was emailed: returns the token and the code.
    const tokenThenNewCode = async () => {
      const token = await verified(RESET);
      await service.request(USER, RESET, message);
      const issued = (await service.issueCode(USER, RESET))!;
      return { token, code: issued.code };
    };

    it('keeps the token usable after a new request and a new code', async () => {
      const { token } = await tokenThenNewCode();

      await expect(consume(RESET, token)).resolves.toEqual({ newEmail: null });
    });

    it('replaces the older token once the newer code is verified, so one token is valid', async () => {
      const { token, code } = await tokenThenNewCode();

      const newer = await service.verifyCode(USER, RESET, code);

      expect(newer).toMatch(/^[\w-]{43}$/);
      expect(rowOf(RESET)).toMatchObject({
        codeHash: null,
        tokenHash: sha256Hex(`${RESET}:${newer}`),
      });
      await expect(consume(RESET, token)).resolves.toBeNull();
      await expect(consume(RESET, newer!)).resolves.toEqual({ newEmail: null });
    });

    it('keeps the token when the newer code is burned by 5 wrong attempts', async () => {
      const { token, code } = await tokenThenNewCode();

      for (let i = 0; i < 5; i++) {
        await service.verifyCode(
          USER,
          RESET,
          code === '000000' ? '111111' : '000000',
        );
      }

      expect(rowOf(RESET)?.codeHash).toBeNull();
      await expect(service.verifyCode(USER, RESET, code)).resolves.toBeNull();
      await expect(consume(RESET, token)).resolves.toEqual({ newEmail: null });
    });

    it('keeps the token when the newer code expires', async () => {
      const { token, code } = await tokenThenNewCode();
      rowOf(RESET)!.expiresAt = new Date(Date.now() - 1000);

      await expect(service.verifyCode(USER, RESET, code)).resolves.toBeNull();
      await expect(consume(RESET, token)).resolves.toEqual({ newEmail: null });
    });

    it('lets an expired token expire, whatever the newer code does', async () => {
      const { token } = await tokenThenNewCode();
      rowOf(RESET)!.tokenExpiresAt = new Date(Date.now() - 1000);

      await expect(consume(RESET, token)).resolves.toBeNull();
    });

    it('issues one token for one code under concurrent verifications', async () => {
      const { code } = await tokenThenNewCode();

      const results = await Promise.all([
        service.verifyCode(USER, RESET, code),
        service.verifyCode(USER, RESET, code),
        service.verifyCode(USER, RESET, code),
      ]);

      const tokens = results.filter((token): token is string => token !== null);
      expect(tokens).toHaveLength(1);
      expect(rowOf(RESET)?.tokenHash).toBe(sha256Hex(`${RESET}:${tokens[0]}`));
    });

    it('issues one token for a first code under concurrent verifications', async () => {
      pending(RESET, '123456');

      const results = await Promise.all([
        service.verifyCode(USER, RESET, '123456'),
        service.verifyCode(USER, RESET, '123456'),
      ]);

      expect(results.filter(Boolean)).toHaveLength(1);
    });

    it('clears an email-change token when a new code is issued, as a new request does', async () => {
      pending(EMAIL, '123456', { newEmail: 'new@example.com' });
      const token = (await service.verifyCode(USER, EMAIL, '123456'))!;

      await service.issueCode(USER, EMAIL);

      await expect(consume(EMAIL, token)).resolves.toBeNull();
    });
  });
});
