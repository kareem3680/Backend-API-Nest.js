import request from 'supertest';
import { io, Socket } from 'socket.io-client';
import { AuthorizationService } from '@nestjs/authorization';
import { SESSION_ERRORS } from '../src/modules/identity/auth/session-validation.js';
import { AuthService } from '../src/modules/identity/auth/auth.service.js';
import { UsersRepository } from '../src/modules/identity/users/repository/users.repository.js';
import { RefreshToken } from '../src/modules/identity/entities/refresh-token.entity.js';
import { User } from '../src/modules/identity/entities/user.entity.js';
import { Company } from '../src/modules/identity/entities/company.entity.js';
import { CacheService } from '../src/shared/cache/cache.service.js';
import {
  createCompany,
  createE2eApp,
  createUser,
  E2eContext,
  fcmTokensOf,
  resetRateLimits,
  superAdminFor,
  tokensFor,
  waitFor,
} from './e2e-app.js';

type Tokens = { accessToken: string; refreshToken: string };

// Log-out, password changes, deactivation and suspension end the sessions that exist at that
// moment, at once and everywhere, and never one that is opened afterwards.
describe('Ending sessions (e2e)', () => {
  let ctx: E2eContext;
  let company: Company;
  let rootToken: string;
  let seq = 0;
  const sockets: Socket[] = [];

  const api = (path: string) => `/api/v1${path}`;
  const http = () => request(ctx.app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const users = () => ctx.dataSource.getRepository(User);

  const account = async (label: string, companyId = company.id) =>
    createUser(ctx, `${label}-${++seq}`, 'user', companyId);
  const logIn = async (
    user: User,
    password = 'Passw0rd',
    fcmToken?: string,
  ): Promise<Tokens> => {
    const res = await http()
      .post(api('/auth/log-in'))
      .send({ email: user.email, password, fcmToken })
      .expect(201);
    return (res.body as { data: Tokens }).data;
  };
  const changePassword = (token: string, from: string, to: string) =>
    http()
      .patch(api('/update-password'))
      .set(as(token))
      .send({ currentPassword: from, newPassword: to, newPasswordConfirm: to });

  const connect = (token: string) => {
    const socket = io(ctx.url.replace('[::1]', '127.0.0.1'), {
      auth: { token },
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
    });
    sockets.push(socket);
    return socket;
  };
  const openSocket = async (token: string) => {
    const socket = connect(token);
    await new Promise<void>((resolve, reject) => {
      socket.on('connect', () => resolve());
      socket.on('connect_error', reject);
    });
    await ponged(socket);
    return socket;
  };
  const ponged = (socket: Socket) =>
    new Promise<void>((resolve, reject) => {
      socket.once('pong', () => resolve());
      socket.once('disconnect', () => reject(new Error('disconnected')));
      socket.emit('ping');
    });
  const closed = (socket: Socket) =>
    waitFor(() => Promise.resolve(socket.disconnected || undefined));

  const expectEnded = async (tokens: Tokens, message: string) => {
    const res = await http()
      .get(api('/profile/me'))
      .set(as(tokens.accessToken))
      .expect(401);
    expect((res.body as { message: string }).message).toBe(message);
    await http()
      .post(api('/auth/refresh'))
      .send({ refreshToken: tokens.refreshToken })
      .expect(401);
    const socket = connect(tokens.accessToken);
    await new Promise<void>((resolve, reject) => {
      socket.on('connect_error', () => resolve());
      socket.on('connect', () => reject(new Error('connected')));
    });
  };
  const expectAlive = async (tokens: Tokens) => {
    await http()
      .get(api('/profile/me'))
      .set(as(tokens.accessToken))
      .expect(200);
    await http()
      .post(api('/auth/refresh'))
      .send({ refreshToken: tokens.refreshToken })
      .expect(201);
  };

  beforeAll(async () => {
    ctx = await createE2eApp();
    company = await createCompany(ctx, 'sessions');
    rootToken = (await tokensFor(ctx, await superAdminFor(ctx))).accessToken;
  });
  beforeEach(() => resetRateLimits(ctx.app.get(CacheService)));
  afterEach(() => {
    vi.restoreAllMocks();
    sockets.splice(0).forEach((socket) => socket.close());
  });
  afterAll(async () => {
    await ctx?.app.close();
  });

  describe('log-out', () => {
    it('refuses every access token, refresh token and socket of the account at once', async () => {
      const user = await account('logout');
      const phone = await logIn(user, 'Passw0rd', `device-${seq}`);
      const laptop = await logIn(user);
      const open = await openSocket(laptop.accessToken);

      await http()
        .post(api('/auth/log-out'))
        .set(as(phone.accessToken))
        .expect(201);

      await closed(open);
      await expectEnded(phone, SESSION_ERRORS.ENDED);
      await expectEnded(laptop, SESSION_ERRORS.ENDED);
      expect(await fcmTokensOf(ctx, user.id)).toEqual([]);
      const stored = await ctx.dataSource
        .getRepository(RefreshToken)
        .findBy({ userId: user.id });
      expect(stored.length).toBeGreaterThan(0);
      expect(stored.every((token) => token.revoked)).toBe(true);
    });

    it('lets a new log-in work immediately, and keeps the other accounts signed in', async () => {
      const user = await account('logout-again');
      const other = await logIn(await account('bystander'));
      const first = await logIn(user);
      await http()
        .post(api('/auth/log-out'))
        .set(as(first.accessToken))
        .expect(201);

      const second = await logIn(user);
      await openSocket(second.accessToken);
      await expectAlive(second);
      await expectAlive(other);
    });

    it('does not move the updated time of the account', async () => {
      const user = await account('logout-time');
      const { accessToken } = await logIn(user);
      const before = await users().findOneByOrFail({ id: user.id });

      await http().post(api('/auth/log-out')).set(as(accessToken)).expect(201);

      const after = await users().findOneByOrFail({ id: user.id });
      expect(after.updatedAt).toEqual(before.updatedAt);
      expect(after.sessionVersion).toBe(before.sessionVersion + 1);
    });

    it('registers no device for a session that ended meanwhile', async () => {
      const user = await account('late-device');
      const session = await users().findOneByOrFail({ id: user.id });
      const { accessToken } = await logIn(user);
      await http().post(api('/auth/log-out')).set(as(accessToken)).expect(201);

      const stored = await ctx.app
        .get(UsersRepository)
        .assignFcmToken(session, `late-${seq}`);

      expect(stored).toBe(false);
      expect(await fcmTokensOf(ctx, user.id)).toEqual([]);
    });
  });

  it('two quick password changes: the earlier one, finishing last, keeps the session of the later one', async () => {
    const user = await account('two-changes');
    const start = await logIn(user);
    const old = await openSocket(start.accessToken);

    // Holds the first change after its commit, before it signs its own tokens.
    const auth = ctx.app.get(AuthService);
    const issueTokens = auth.issueTokens.bind(auth);
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let committed!: () => void;
    const firstCommitted = new Promise<void>(
      (resolve) => (committed = resolve),
    );
    vi.spyOn(auth, 'issueTokens').mockImplementationOnce(async (signedIn) => {
      committed();
      await released;
      return issueTokens(signedIn);
    });
    const first = changePassword(start.accessToken, 'Passw0rd', 'Second-Pass1');
    const firstDone = first.then((res) => res);
    await firstCommitted;

    const between = await logIn(user, 'Second-Pass1');
    const res = await changePassword(
      between.accessToken,
      'Second-Pass1',
      'Third-Pass1',
    ).expect(200);
    const later = res.body as Tokens;
    const live = await openSocket(later.accessToken);

    release();
    const earlier = (await firstDone).body as Tokens;

    await closed(old);
    await ponged(live);
    await expectAlive(later);
    await expectEnded(earlier, SESSION_ERRORS.PASSWORD_CHANGED);
    await expectEnded(between, SESSION_ERRORS.PASSWORD_CHANGED);
  });

  describe('an administrator', () => {
    it('ends the sessions for good when deactivating: activation does not bring them back', async () => {
      const user = await account('reactivated');
      const tokens = await logIn(user, 'Passw0rd', `reactivated-${seq}`);
      const open = await openSocket(tokens.accessToken);
      const act = (action: string) =>
        http()
          .patch(api(`/admin-dashboard/${action}/${user.id}`))
          .set(as(rootToken))
          .expect(200);

      await act('deactivate');
      await closed(open);
      await expectEnded(tokens, SESSION_ERRORS.DEACTIVATED);
      await act('activate');

      await expectEnded(tokens, SESSION_ERRORS.ENDED);
      expect(await fcmTokensOf(ctx, user.id)).toEqual([]);
      await expectAlive(await logIn(user));
    });

    it('ends the sessions of a suspended company for good', async () => {
      const own = await createCompany(ctx, `suspended-${++seq}`);
      const user = await account('suspended', own.id);
      const tokens = await logIn(user);
      const act = (action: string) =>
        http()
          .patch(api(`/companies/${action}/${own.id}`))
          .set(as(rootToken))
          .expect(200);

      await act('deactivate');
      await expectEnded(tokens, SESSION_ERRORS.COMPANY_SUSPENDED);
      await act('activate');

      await expectEnded(tokens, SESSION_ERRORS.ENDED);
      await expectAlive(await logIn(user));
    });

    it.each(['activate', 'deactivate'])(
      'does not undo a password change made while it was about to %s the account',
      async (action) => {
        const user = await account('stale-write');
        const tokens = await logIn(user);
        // Changes the password after the service loaded the account and before it writes.
        const authorization = ctx.app.get(AuthorizationService);
        const can = authorization.can.bind(authorization);
        let changed = false;
        vi.spyOn(authorization, 'can').mockImplementation(async (...args) => {
          const allowed = await can(...args);
          if (args[1] === 'manage' && !changed) {
            changed = true;
            await changePassword(
              tokens.accessToken,
              'Passw0rd',
              'Changed-Pass1',
            ).expect(200);
          }
          return allowed;
        });

        await http()
          .patch(api(`/admin-dashboard/${action}/${user.id}`))
          .set(as(rootToken))
          .expect(200);

        expect(changed).toBe(true);
        const stored = await users().findOneByOrFail({ id: user.id });
        expect(stored.changedPasswordAt).toBeInstanceOf(Date);
        expect(stored.sessionVersion).toBeGreaterThan(user.sessionVersion);
        expect(stored.active).toBe(action === 'activate');
      },
    );
  });

  describe('lock order', () => {
    // Takes the account's row, as a code request or a log-out does, runs the other operation
    // until it waits, then takes the rows that operation needs next.
    const whileUserLocked = async <T>(
      userId: string,
      start: () => Promise<T>,
      next: string,
    ): Promise<T> => {
      const runner = ctx.dataSource.createQueryRunner();
      await runner.startTransaction();
      try {
        await runner.query(`SELECT 1 FROM users WHERE id = $1 FOR UPDATE`, [
          userId,
        ]);
        const other = start();
        await waitFor(async () => {
          const [{ waiting }] = (await ctx.dataSource.query(
            `SELECT count(*)::int AS waiting FROM pg_stat_activity
             WHERE wait_event_type = 'Lock' AND datname = current_database()`,
          )) as { waiting: number }[];
          return waiting > 0 || undefined;
        });
        await runner.query(next, [userId]);
        await runner.commitTransaction();
        return await other;
      } catch (error) {
        await runner.rollbackTransaction().catch(() => undefined);
        throw error;
      } finally {
        await runner.release();
      }
    };

    it('a password reset does not deadlock with a code request for the same account', async () => {
      const user = await account('reset-lock');
      await http()
        .post(api('/forget-password/send-reset-code'))
        .send({ email: user.email })
        .expect(201);
      const mail = await waitFor(() =>
        Promise.resolve(
          ctx.mailbox.find({ to: user.email!, template: 'reset-code' }),
        ),
      );
      const verified = await http()
        .post(api('/forget-password/verify-reset-code'))
        .send({
          email: user.email,
          resetCode: /(\d{6})/.exec(mail.text!)![1],
        })
        .expect(201);
      const { verificationToken } = verified.body as {
        verificationToken: string;
      };

      const res = await whileUserLocked(
        user.id,
        () =>
          http()
            .put(api('/forget-password/reset-password'))
            .send({
              email: user.email,
              verificationToken,
              newPassword: 'Changed-Pass1',
              confirmNewPassword: 'Changed-Pass1',
            })
            .then((response) => response),
        `UPDATE verification_codes SET updated_at = now() WHERE user_id = $1`,
      );

      expect(res.status).toBe(200);
    });

    it('a company deletion does not deadlock with a log-out of one of its users', async () => {
      const own = await createCompany(ctx, `deleted-${++seq}`);
      const user = await account('deleted', own.id);
      await logIn(user);

      const res = await whileUserLocked(
        user.id,
        () =>
          http()
            .delete(api(`/companies/${own.id}`))
            .set(as(rootToken))
            .then((response) => response),
        `UPDATE refresh_tokens SET revoked = true WHERE user_id = $1::text`,
      );

      expect(res.status).toBe(200);
      expect(await users().existsBy({ id: user.id })).toBe(false);
    });
  });
});
