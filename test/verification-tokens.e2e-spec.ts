import { randomBytes } from 'crypto';
import request from 'supertest';
import { io, Socket } from 'socket.io-client';
import { PasswordHasher } from '@nestjs/authentication';
import { SOCKET_EVENTS } from '../src/shared/socket/constants/socket.constants.js';
import { SocketGateway } from '../src/shared/socket/socket.gateway.js';
import {
  getRoleRoom,
  getUserRoom,
} from '../src/shared/socket/helpers/socket.room-helper.js';
import { JwtAuth } from '../src/modules/identity/auth/providers/jwt-auth.provider.js';
import { User } from '../src/modules/identity/entities/user.entity.js';
import { Company } from '../src/modules/identity/entities/company.entity.js';
import { VerificationCode } from '../src/modules/identity/entities/verification-code.entity.js';
import { CacheService } from '../src/shared/cache/cache.service.js';
import { VerificationService } from '../src/modules/identity/verification/verification.service.js';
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

// Password reset and email change: a mailed code is verified into a short-lived token that
// only the operation it was issued for, on the account it was issued for, can spend once.
type Auth = Record<string, string>;
type Tokens = { accessToken: string; refreshToken: string };

describe('Verification tokens (e2e)', () => {
  let ctx: E2eContext;
  let company: Company;
  let seq = 0;

  const api = (path: string) => `/api/v1${path}`;
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const http = () => request(ctx.app.getHttpServer());
  const codeIn = (text: string) => /(\d{6})/.exec(text)![1];

  // A fresh account per test, so throttling and pending codes never carry over.
  const account = async (label: string) => {
    const user = await createUser(ctx, `${label}-${++seq}`, 'user', company.id);
    const { accessToken } = await tokensFor(ctx, user);
    return { user, auth: bearer(accessToken) };
  };
  const newAddress = (label: string) =>
    `${label}-${++seq}-${Date.now()}@new.test`;

  const resetToken = async (user: User): Promise<string> => {
    await http()
      .post(api('/forget-password/send-reset-code'))
      .send({ email: user.email })
      .expect(201);
    const mail = await waitFor(() =>
      Promise.resolve(
        ctx.mailbox.find({ to: user.email!, template: 'reset-code' }),
      ),
    );
    const res = await http()
      .post(api('/forget-password/verify-reset-code'))
      .send({ email: user.email, resetCode: codeIn(mail.text!) })
      .expect(201);
    return (res.body as { verificationToken: string }).verificationToken;
  };
  const resetPassword = (user: User, verificationToken: string) =>
    http().put(api('/forget-password/reset-password')).send({
      email: user.email,
      verificationToken,
      newPassword: 'Changed-Passw0rd',
      confirmNewPassword: 'Changed-Passw0rd',
    });

  const requestEmailChange = (auth: Auth, newEmail: string) =>
    http()
      .post(api('/profile/me/send-email-code'))
      .set(auth)
      .send({ newEmail, currentPassword: 'Passw0rd' });
  const emailCodeMails = (newEmail: string) =>
    ctx.mailbox.filter({ to: newEmail, template: 'email-change-code' });
  // Waits for a code mail newer than the first `seen` ones: two accounts may claim one address.
  const emailCode = async (newEmail: string, seen = 0) => {
    const mail = await waitFor(() =>
      Promise.resolve(
        emailCodeMails(newEmail).length > seen
          ? ctx.mailbox.find({ to: newEmail, template: 'email-change-code' })
          : undefined,
      ),
    );
    return codeIn(mail.text!);
  };
  const emailToken = async (auth: Auth, newEmail: string) => {
    const seen = emailCodeMails(newEmail).length;
    await requestEmailChange(auth, newEmail).expect(201);
    const res = await http()
      .post(api('/profile/me/verify-email-code'))
      .set(auth)
      .send({ code: await emailCode(newEmail, seen) })
      .expect(201);
    return (res.body as { verificationToken: string }).verificationToken;
  };
  const changeEmail = (auth: Auth, verificationToken: string) =>
    http()
      .put(api('/profile/me/change-email'))
      .set(auth)
      .send({ verificationToken });
  const emailOf = async (user: User) =>
    (await ctx.dataSource.getRepository(User).findOneByOrFail({ id: user.id }))
      .email;

  beforeAll(async () => {
    ctx = await createE2eApp();
    company = await createCompany(ctx, 'verification');
  });

  // Every test calls the public reset routes, which allow 5 calls a minute from one address.
  beforeEach(async () => {
    await resetRateLimits(ctx.app.get(CacheService));
  });

  afterAll(async () => {
    await ctx?.app.close();
  });

  describe('password reset', () => {
    it('returns a token on verification and stores it only as a hash', async () => {
      const { user } = await account('reset-hash');

      const token = await resetToken(user);

      expect(token).toMatch(/^[\w-]{43}$/);
      const row = await ctx.dataSource
        .getRepository(VerificationCode)
        .findOneByOrFail({ userId: user.id, purpose: 'password-reset' });
      expect(row.tokenHash).not.toContain(token);
      expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    });

    it('needs the token: a verified code alone, or a made-up token, resets nothing', async () => {
      const { user } = await account('reset-missing');
      await resetToken(user);

      await http()
        .put(api('/forget-password/reset-password'))
        .send({
          email: user.email,
          newPassword: 'Changed-Passw0rd',
          confirmNewPassword: 'Changed-Passw0rd',
        })
        .expect(400);
      await resetPassword(user, 'x'.repeat(43)).expect(400);
    });

    it('spends the token once, and only one of two concurrent resets gets through', async () => {
      const { user } = await account('reset-race');
      const token = await resetToken(user);

      const results = await Promise.all([
        resetPassword(user, token),
        resetPassword(user, token),
      ]);

      expect(results.map((res) => res.status).sort((a, b) => a - b)).toEqual([
        200, 400,
      ]);
      await resetPassword(user, token).expect(400);
    });

    it('verifies a code once', async () => {
      const { user } = await account('reset-code-once');
      await http()
        .post(api('/forget-password/send-reset-code'))
        .send({ email: user.email })
        .expect(201);
      const mail = await waitFor(() =>
        Promise.resolve(ctx.mailbox.find({ to: user.email! })),
      );
      const verify = () =>
        http()
          .post(api('/forget-password/verify-reset-code'))
          .send({ email: user.email, resetCode: codeIn(mail.text!) });

      await verify().expect(201);
      await verify().expect(401);
    });

    it('refuses an expired token', async () => {
      const { user } = await account('reset-expired');
      const token = await resetToken(user);
      await ctx.dataSource
        .getRepository(VerificationCode)
        .update(
          { userId: user.id, purpose: 'password-reset' },
          { tokenExpiresAt: new Date(Date.now() - 1000) },
        );

      await resetPassword(user, token).expect(400);
    });
  });

  // Anyone who knows an address can ask for a reset code; that must not take away a token its
  // owner already verified. Requests are 2 minutes apart, so tests move earlier requests back.
  describe('a reset while the account is being blocked', () => {
    const ownAccount = async (label: string) => {
      const own = await createCompany(ctx, `${label}-${++seq}`);
      const user = await createUser(ctx, `${label}-${++seq}`, 'user', own.id);
      return { own, user, token: await resetToken(user) };
    };
    const passwordOf = async (user: User) =>
      (
        await ctx.dataSource.getRepository(User).findOneOrFail({
          where: { id: user.id },
          select: { id: true, password: true },
        })
      ).password;
    const pause = (ms: number) =>
      new Promise<undefined>((resolve) =>
        setTimeout(() => resolve(undefined), ms),
      );

    // The change is made, not yet committed, when the reset has already found the account valid.
    it.each<[string, (own: Company, user: User) => [string, string]]>([
      [
        'its company is suspended',
        (own) => ['UPDATE companies SET active = false WHERE id = $1', own.id],
      ],
      [
        'it is deactivated',
        (_own, user) => [
          'UPDATE users SET active = false WHERE id = $1',
          user.id,
        ],
      ],
      [
        'it leaves its company',
        (_own, user) => [
          'UPDATE users SET company_id = NULL, job_id = NULL WHERE id = $1',
          user.id,
        ],
      ],
    ])('is refused when %s before it commits', async (_label, change) => {
      const { own, user, token } = await ownAccount('reset-blocked');
      const before = await passwordOf(user);
      const block = ctx.dataSource.createQueryRunner();
      await block.connect();
      await block.startTransaction();
      try {
        const [sql, id] = change(own, user);
        await block.query(sql, [id]);
        const reset = resetPassword(user, token).then((res) => res);
        expect(await Promise.race([reset, pause(1500)])).toBeUndefined();
        await block.commitTransaction();

        const res = await reset;
        expect(res.status).toBe(400);
        expect((res.body as { message: string }).message).toBe(
          'Reset code is not verified',
        );
        expect(await passwordOf(user)).toBe(before);
      } finally {
        if (block.isTransactionActive) {
          await block.rollbackTransaction();
        }
        await block.release();
      }
    });

    it('makes a suspension that starts during the reset wait until it has committed', async () => {
      const { own, user, token } = await ownAccount('reset-first');
      const root = await superAdminFor(ctx);
      const auth = bearer((await tokensFor(ctx, root)).accessToken);
      const isActive = async () =>
        (
          await ctx.dataSource
            .getRepository(Company)
            .findOneByOrFail({ id: own.id })
        ).active;
      const verification = ctx.app.get(VerificationService);
      const invalidateAll = verification.invalidateAll.bind(verification);
      let reached!: () => void;
      const uncommitted = new Promise<void>((r) => (reached = r));
      let commit!: () => void;
      const committed = new Promise<void>((r) => (commit = r));
      const spy = vi
        .spyOn(verification, 'invalidateAll')
        .mockImplementationOnce(async (manager, userId) => {
          await invalidateAll(manager, userId);
          reached();
          await committed;
        });

      try {
        const reset = resetPassword(user, token).then((res) => res);
        await uncommitted;
        const suspension = http()
          .patch(api(`/companies/deactivate/${own.id}`))
          .set(auth)
          .then((res) => res);
        expect(await Promise.race([suspension, pause(1000)])).toBeUndefined();
        expect(await isActive()).toBe(true);
        commit();

        expect((await reset).status).toBe(200);
        expect((await suspension).status).toBe(200);
        expect(await isActive()).toBe(false);
        const { accessToken } = (await reset).body as { accessToken: string };
        await http()
          .get(api('/profile/me'))
          .set(bearer(accessToken))
          .expect(401);
      } finally {
        commit();
        spy.mockRestore();
      }
    });
  });

  describe('a verified reset token next to a newer code', () => {
    const afterCooldown = (user: User) =>
      ctx.dataSource.query(
        `UPDATE verification_requests SET requested_at = requested_at - interval '3 minutes' WHERE user_id = $1`,
        [user.id],
      );
    const resetMails = (user: User) =>
      ctx.mailbox.filter({ to: user.email!, template: 'reset-code' });
    const newResetCode = async (user: User) => {
      await afterCooldown(user);
      const seen = resetMails(user).length;
      await http()
        .post(api('/forget-password/send-reset-code'))
        .send({ email: user.email })
        .expect(201);
      const mail = await waitFor(() =>
        Promise.resolve(
          resetMails(user).length > seen ? resetMails(user).at(-1) : undefined,
        ),
      );
      return codeIn(mail.text!);
    };
    const verifyReset = (user: User, resetCode: string) =>
      http()
        .post(api('/forget-password/verify-reset-code'))
        .send({ email: user.email, resetCode });
    const tokenThenNewCode = async (label: string) => {
      const { user, auth } = await account(label);
      const token = await resetToken(user);
      const code = await newResetCode(user);
      await resetRateLimits(ctx.app.get(CacheService));
      return { user, auth, token, code };
    };

    it('keeps the token usable after a new request, and the reset ends the newer code', async () => {
      const { user, token, code } = await tokenThenNewCode('keep-new-request');

      await resetPassword(user, token).expect(200);
      await verifyReset(user, code).expect(401);
    });

    it('replaces the older token once the newer code is verified', async () => {
      const { user, token, code } = await tokenThenNewCode('keep-replaced');

      const verified = await verifyReset(user, code).expect(201);
      const newer = (verified.body as { verificationToken: string })
        .verificationToken;

      await resetPassword(user, token).expect(400);
      await resetPassword(user, newer).expect(200);
    });

    it('keeps the token when the newer code is burned by 5 wrong attempts', async () => {
      const { user, token, code } = await tokenThenNewCode('keep-burned');
      const wrong = code === '000000' ? '111111' : '000000';

      for (let i = 0; i < 5; i++) {
        await verifyReset(user, wrong).expect(401);
      }
      await resetRateLimits(ctx.app.get(CacheService));
      await verifyReset(user, code).expect(401);

      await resetPassword(user, token).expect(200);
    });

    it('keeps the token when the newer code expires', async () => {
      const { user, token, code } = await tokenThenNewCode('keep-expired');
      await ctx.dataSource
        .getRepository(VerificationCode)
        .update(
          { userId: user.id, purpose: 'password-reset' },
          { expiresAt: new Date(Date.now() - 1000) },
        );

      await verifyReset(user, code).expect(401);
      await resetPassword(user, token).expect(200);
    });

    it('issues one token for one code under concurrent verifications', async () => {
      const { user, token, code } = await tokenThenNewCode('keep-race');

      const results = await Promise.all([
        verifyReset(user, code),
        verifyReset(user, code),
        verifyReset(user, code),
      ]);

      expect(results.map((res) => res.status).sort((a, b) => a - b)).toEqual([
        201, 401, 401,
      ]);
      const [winner] = results.filter((res) => res.status === 201);
      await resetPassword(user, token).expect(400);
      await resetPassword(
        user,
        (winner.body as { verificationToken: string }).verificationToken,
      ).expect(200);
    });

    it('a password change deletes the token and the newer code', async () => {
      const { user, auth, token, code } = await tokenThenNewCode('keep-update');

      await http()
        .patch(api('/update-password'))
        .set(auth)
        .send({
          currentPassword: 'Passw0rd',
          newPassword: 'Changed-Passw0rd',
          newPasswordConfirm: 'Changed-Passw0rd',
        })
        .expect(200);

      await verifyReset(user, code).expect(401);
      await resetPassword(user, token).expect(400);
    });

    it('an email change deletes the token and the newer code', async () => {
      const { user, auth, token, code } = await tokenThenNewCode('keep-email');
      const target = newAddress('keep-email');

      await changeEmail(auth, await emailToken(auth, target)).expect(200);

      expect(
        await ctx.dataSource
          .getRepository(VerificationCode)
          .countBy({ userId: user.id }),
      ).toBe(0);
      await http()
        .post(api('/forget-password/verify-reset-code'))
        .send({ email: target, resetCode: code })
        .expect(401);
      await http()
        .put(api('/forget-password/reset-password'))
        .send({
          email: target,
          verificationToken: token,
          newPassword: 'Changed-Passw0rd',
          confirmNewPassword: 'Changed-Passw0rd',
        })
        .expect(400);
    });

    it('a new email-change request still replaces the verified email token', async () => {
      const { user, auth } = await account('email-replaced');
      const token = await emailToken(auth, newAddress('email-replaced'));
      await afterCooldown(user);

      await requestEmailChange(auth, newAddress('email-replaced-2')).expect(
        201,
      );

      await changeEmail(auth, token).expect(400);
      expect(await emailOf(user)).toBe(user.email);
    });
  });

  describe('purpose binding', () => {
    it('a reset token never changes the email, and an email token never resets the password', async () => {
      const { user, auth } = await account('cross');
      const target = newAddress('cross');
      const resetTok = await resetToken(user);
      const emailTok = await emailToken(auth, target);

      await changeEmail(auth, resetTok).expect(400);
      await resetPassword(user, emailTok).expect(400);

      expect(await emailOf(user)).toBe(user.email);
      // Both are still good for what they were issued for.
      await changeEmail(auth, emailTok).expect(200);
    });

    it("an email token of one user does not change another user's email", async () => {
      const owner = await account('owner');
      const other = await account('other');
      const token = await emailToken(owner.auth, newAddress('owner'));

      await changeEmail(other.auth, token).expect(400);
      expect(await emailOf(other.user)).toBe(other.user.email);
    });
  });

  describe('email change', () => {
    it('mails the code to the new address, then changes the email and tells the old one', async () => {
      const { user, auth } = await account('change');
      const target = newAddress('change');

      await requestEmailChange(auth, target).expect(201);
      const code = await emailCode(target);
      expect(
        ctx.mailbox.find({ to: user.email!, template: 'email-change-code' }),
      ).toBeUndefined();

      const verified = await http()
        .post(api('/profile/me/verify-email-code'))
        .set(auth)
        .send({ code })
        .expect(201);
      const { verificationToken } = verified.body as {
        verificationToken: string;
      };
      expect(await emailOf(user)).toBe(user.email);

      const changed = await changeEmail(auth, verificationToken).expect(200);

      expect((changed.body as { data: { email: string } }).data.email).toBe(
        target,
      );
      expect(await emailOf(user)).toBe(target);
      await waitFor(() =>
        Promise.resolve(
          ctx.mailbox.find({ to: user.email!, template: 'email-changed' }),
        ),
      );
      await http()
        .post(api('/auth/log-in'))
        .send({ email: target, password: 'Passw0rd' })
        .expect(201);
      await changeEmail(auth, verificationToken).expect(400);
    });

    it('checks the password, the address and the code before anything changes', async () => {
      const { user, auth } = await account('checks');
      const taken = await account('taken');
      const target = newAddress('checks');

      await http()
        .post(api('/profile/me/send-email-code'))
        .set(auth)
        .send({ newEmail: target, currentPassword: 'wrong-Passw0rd' })
        .expect(401);
      await requestEmailChange(auth, user.email!).expect(400);
      await requestEmailChange(auth, taken.user.email!).expect(400);
      expect(ctx.mailbox.find({ to: target })).toBeUndefined();

      await requestEmailChange(auth, target).expect(201);
      await emailCode(target);
      await http()
        .post(api('/profile/me/verify-email-code'))
        .set(auth)
        .send({ code: '000000' })
        .expect(401);
      await requestEmailChange(auth, newAddress('again')).expect(429);
    });

    it('no longer takes an email through the profile update', async () => {
      const { user, auth } = await account('patch');

      await http()
        .patch(api('/profile/me'))
        .set(auth)
        .send({ email: newAddress('patch') })
        .expect(400);
      expect(await emailOf(user)).toBe(user.email);
    });

    it('lets only one of two concurrent changes through', async () => {
      const { auth } = await account('change-race');
      const token = await emailToken(auth, newAddress('change-race'));

      const results = await Promise.all([
        changeEmail(auth, token),
        changeEmail(auth, token),
      ]);

      expect(results.map((res) => res.status).sort((a, b) => a - b)).toEqual([
        200, 400,
      ]);
    });

    it('refuses the change when the address was taken meanwhile, and keeps the token', async () => {
      const { user, auth } = await account('change-taken');
      const target = newAddress('change-taken');
      const token = await emailToken(auth, target);
      const squatter = await account('squatter');
      await ctx.dataSource
        .getRepository(User)
        .update(squatter.user.id, { email: target });

      await changeEmail(auth, token).expect(400);

      expect(await emailOf(user)).toBe(user.email);
      await ctx.dataSource
        .getRepository(User)
        .update(squatter.user.id, { email: squatter.user.email });
      await changeEmail(auth, token).expect(200);
    });
  });

  describe('invalidation', () => {
    it('a password reset ends a pending email change', async () => {
      const { user, auth } = await account('inv-reset');
      const token = await emailToken(auth, newAddress('inv-reset'));

      await resetPassword(user, await resetToken(user)).expect(200);

      const { accessToken } = await tokensFor(ctx, user);
      await changeEmail(bearer(accessToken), token).expect(400);
    });

    it('a password change ends a pending email change and a verified reset', async () => {
      const { user, auth } = await account('inv-update');
      const emailTok = await emailToken(auth, newAddress('inv-update'));
      const resetTok = await resetToken(user);

      const updated = await http()
        .patch(api('/update-password'))
        .set(auth)
        .send({
          currentPassword: 'Passw0rd',
          newPassword: 'Changed-Passw0rd',
          newPasswordConfirm: 'Changed-Passw0rd',
        })
        .expect(200);
      const { accessToken } = updated.body as { accessToken: string };

      await changeEmail(bearer(accessToken), emailTok).expect(400);
      await resetPassword(user, resetTok).expect(400);
    });

    it('an email change ends a reset verified for the old address', async () => {
      const { user, auth } = await account('inv-email');
      const resetTok = await resetToken(user);
      const target = newAddress('inv-email');

      await changeEmail(auth, await emailToken(auth, target)).expect(200);

      await http()
        .put(api('/forget-password/reset-password'))
        .send({
          email: target,
          verificationToken: resetTok,
          newPassword: 'Changed-Passw0rd',
          confirmNewPassword: 'Changed-Passw0rd',
        })
        .expect(400);
    });
  });

  describe('sessions', () => {
    const logIn = (email: string, password = 'Passw0rd') =>
      http().post(api('/auth/log-in')).send({ email, password });
    const session = async (email: string, password?: string) =>
      ((await logIn(email, password).expect(201)).body as { data: Tokens })
        .data;
    const refresh = (refreshToken: string) =>
      http().post(api('/auth/refresh')).send({ refreshToken });
    const me = (accessToken: string) =>
      http().get(api('/profile/me')).set(bearer(accessToken));
    const openSocket = async (accessToken: string): Promise<Socket> => {
      const socket = io(ctx.url.replace('[::1]', '127.0.0.1'), {
        auth: { token: accessToken },
        transports: ['websocket'],
        reconnection: false,
        forceNew: true,
      });
      await new Promise<void>((resolve, reject) => {
        socket.on('connect', () => resolve());
        socket.on('connect_error', reject);
      });
      return socket;
    };
    const ping = (socket: Socket) => {
      const pong = new Promise<{ message: string }>((resolve) =>
        socket.once(SOCKET_EVENTS.PONG, resolve),
      );
      socket.emit(SOCKET_EVENTS.PING);
      return pong;
    };

    it('a reset closes a socket that is already open, and its token cannot connect again', async () => {
      const { user } = await account('reset-socket');
      const before = await session(user.email!);
      const socket = await openSocket(before.accessToken);
      expect((await ping(socket)).message).toBe('pong');
      const disconnected = new Promise<string>((resolve) =>
        socket.on('disconnect', resolve),
      );

      await resetPassword(user, await resetToken(user)).expect(200);

      expect(await disconnected).toBe('io server disconnect');
      expect(socket.connected).toBe(false);
      socket.close();
      const retry = io(ctx.url.replace('[::1]', '127.0.0.1'), {
        auth: { token: before.accessToken },
        transports: ['websocket'],
        reconnection: false,
        forceNew: true,
      });
      const error = await new Promise<Error & { data?: unknown }>((resolve) =>
        retry.on('connect_error', resolve),
      );
      retry.close();
      expect(error.data).toEqual({ code: 'AUTH_FAILED', statusCode: 401 });
    });

    it('an email change keeps an open socket connected and answering', async () => {
      const { user } = await account('change-socket');
      const before = await session(user.email!);
      const auth = bearer(before.accessToken);
      const socket = await openSocket(before.accessToken);
      let disconnected = false;
      socket.on('disconnect', () => (disconnected = true));

      await changeEmail(
        auth,
        await emailToken(auth, newAddress('change-socket')),
      ).expect(200);

      try {
        expect((await ping(socket)).message).toBe('pong');
        expect(socket.connected).toBe(true);
        expect(disconnected).toBe(false);
      } finally {
        socket.close();
      }
    });

    it('a reset ends every earlier session; the new password and the returned session work', async () => {
      const { user } = await account('reset-sessions');
      const before = await session(user.email!);

      const reset = await resetPassword(user, await resetToken(user)).expect(
        200,
      );
      const after = reset.body as Tokens;

      await me(before.accessToken).expect(401);
      await refresh(before.refreshToken).expect(401);
      await logIn(user.email!).expect(401);
      await logIn(user.email!, 'Changed-Passw0rd').expect(201);
      await me(after.accessToken).expect(200);
      await refresh(after.refreshToken).expect(201);
    });

    it('an email change keeps every session; the new email signs in, the old one does not', async () => {
      const { user } = await account('change-sessions');
      const before = await session(user.email!);
      const auth = bearer(before.accessToken);
      const target = newAddress('change-sessions');

      await changeEmail(auth, await emailToken(auth, target)).expect(200);

      await me(before.accessToken).expect(200);
      await refresh(before.refreshToken).expect(201);
      await logIn(target).expect(201);
      await logIn(user.email!).expect(401);
    });

    it('refuses access, refresh and socket for a sign-in a millisecond older than the password change', async () => {
      const { user } = await account('same-second');
      const before = await session(user.email!);
      const claims = JSON.parse(
        Buffer.from(before.accessToken.split('.')[1], 'base64url').toString(),
      ) as { signed_in_at_ms: number };
      // Written directly, so nothing is revoked: only the sign-in time can refuse these tokens.
      await ctx.dataSource.getRepository(User).update(user.id, {
        changedPasswordAt: new Date(claims.signed_in_at_ms + 1),
      });

      await me(before.accessToken).expect(401);
      await refresh(before.refreshToken).expect(401);
      const socket = io(ctx.url.replace('[::1]', '127.0.0.1'), {
        auth: { token: before.accessToken },
        transports: ['websocket'],
        reconnection: false,
        forceNew: true,
      });
      const error = await new Promise<Error & { data?: unknown }>((resolve) =>
        socket.on('connect_error', resolve),
      );
      socket.close();
      expect(error.data).toEqual({ code: 'AUTH_FAILED', statusCode: 401 });

      // A sign-in at or after the change works on all three.
      const after = await session(user.email!);
      await me(after.accessToken).expect(200);
      await refresh(after.refreshToken).expect(201);
    });

    it.each(['change', 'reset'] as const)(
      'gives no working session to a log-in that checked the old password during a password %s',
      async (kind) => {
        const { user, auth } = await account(`race-${kind}`);
        const verificationToken =
          kind === 'reset' ? await resetToken(user) : undefined;
        const hasher = ctx.app.get(PasswordHasher, { strict: false });
        const verify = hasher.verify.bind(hasher);
        let checked!: () => void;
        const oldPasswordChecked = new Promise<void>((r) => (checked = r));
        let release!: () => void;
        const released = new Promise<void>((r) => (release = r));
        // Holds the log-in right after it verified the old password, before it issues tokens.
        const spy = vi
          .spyOn(hasher, 'verify')
          .mockImplementationOnce(async (password, hash) => {
            const valid = await verify(password, hash);
            checked();
            await released;
            return valid;
          });

        try {
          const raced = logIn(user.email!).then((res) => res);
          await oldPasswordChecked;
          if (kind === 'change') {
            await http()
              .patch(api('/update-password'))
              .set(auth)
              .send({
                currentPassword: 'Passw0rd',
                newPassword: 'Changed-Passw0rd',
                newPasswordConfirm: 'Changed-Passw0rd',
              })
              .expect(200);
          } else {
            await resetPassword(user, verificationToken!).expect(200);
          }
          release();
          const res = await raced;

          expect(res.status).toBe(201);
          const late = (res.body as { data: Tokens }).data;
          await me(late.accessToken).expect(401);
          await refresh(late.refreshToken).expect(401);
          const socket = io(ctx.url.replace('[::1]', '127.0.0.1'), {
            auth: { token: late.accessToken },
            transports: ['websocket'],
            reconnection: false,
            forceNew: true,
          });
          const error = await new Promise<Error & { data?: unknown }>(
            (resolve) => socket.on('connect_error', resolve),
          );
          socket.close();
          expect(error.data).toEqual({ code: 'AUTH_FAILED', statusCode: 401 });
        } finally {
          release();
          spy.mockRestore();
        }

        await logIn(user.email!).expect(401);
        const after = await session(user.email!, 'Changed-Passw0rd');
        await me(after.accessToken).expect(200);
        await refresh(after.refreshToken).expect(201);
      },
    );

    // Holds the next password check right after it verified, until `release` is called.
    const holdNextPasswordCheck = () => {
      const hasher = ctx.app.get(PasswordHasher, { strict: false });
      const verify = hasher.verify.bind(hasher);
      let checked!: () => void;
      const passwordChecked = new Promise<void>((r) => (checked = r));
      let release!: () => void;
      const released = new Promise<void>((r) => (release = r));
      const spy = vi
        .spyOn(hasher, 'verify')
        .mockImplementationOnce(async (password, hash) => {
          const valid = await verify(password, hash);
          checked();
          await released;
          return valid;
        });
      return {
        passwordChecked,
        release,
        restore: () => {
          release();
          spy.mockRestore();
        },
      };
    };
    const changePassword = (
      accessToken: string,
      currentPassword: string,
      newPassword: string,
    ) =>
      http().patch(api('/update-password')).set(bearer(accessToken)).send({
        currentPassword,
        newPassword,
        newPasswordConfirm: newPassword,
      });
    const commitPassword = async (
      kind: 'change' | 'reset',
      user: User,
      accessToken: string,
      verificationToken?: string,
    ): Promise<Tokens> =>
      kind === 'change'
        ? ((
            await changePassword(
              accessToken,
              'Passw0rd',
              'Changed-Passw0rd',
            ).expect(200)
          ).body as Tokens)
        : ((await resetPassword(user, verificationToken!).expect(200))
            .body as Tokens);
    const storedPassword = (user: User) =>
      ctx.dataSource.query(
        `SELECT password, changed_password_at FROM users WHERE id = $1`,
        [user.id],
      ) as Promise<{ password: string; changed_password_at: Date | null }[]>;
    const pendingCodes = async (user: User) =>
      (
        (await ctx.dataSource.query(
          `SELECT count(*)::int AS n FROM verification_codes WHERE user_id = $1`,
          [user.id],
        )) as { n: number }[]
      )[0].n;

    it.each(['reset', 'change'] as const)(
      'refuses a password change that verified a password replaced by a concurrent %s, and writes nothing',
      async (kind) => {
        const { user } = await account(`late-change-${kind}`);
        const before = await session(user.email!);
        const verificationToken =
          kind === 'reset' ? await resetToken(user) : undefined;
        const hold = holdNextPasswordCheck();

        let late!: request.Response;
        let first!: Tokens;
        try {
          const lateChange = changePassword(
            before.accessToken,
            'Passw0rd',
            'Late-Passw0rd',
          ).then((res) => res);
          await hold.passwordChecked;
          first = await commitPassword(
            kind,
            user,
            before.accessToken,
            verificationToken,
          );
          // State the late change must leave alone: a device, a pending code and the new session.
          await http()
            .post(api('/auth/log-in'))
            .send({
              email: user.email,
              password: 'Changed-Passw0rd',
              fcmToken: `device-${user.id}`,
            })
            .expect(201);
          await ctx.dataSource.query(
            `UPDATE verification_requests SET requested_at = requested_at - interval '3 minutes' WHERE user_id = $1`,
            [user.id],
          );
          await resetRateLimits(ctx.app.get(CacheService));
          await http()
            .post(api('/forget-password/send-reset-code'))
            .send({ email: user.email })
            .expect(201);
          const stored = await storedPassword(user);

          hold.release();
          late = await lateChange;

          expect(late.status).toBe(401);
          expect(late.body).not.toHaveProperty('accessToken');
          expect(await storedPassword(user)).toEqual(stored);
          expect(await fcmTokensOf(ctx, user.id)).toEqual([
            `device-${user.id}`,
          ]);
          expect(await pendingCodes(user)).toBe(1);
        } finally {
          hold.restore();
        }

        await me(first.accessToken).expect(200);
        await refresh(first.refreshToken).expect(201);
        await logIn(user.email!).expect(401);
        await logIn(user.email!, 'Late-Passw0rd').expect(401);
        await logIn(user.email!, 'Changed-Passw0rd').expect(201);
        const wrong = await changePassword(
          first.accessToken,
          'Wrong-Passw0rd',
          'Other-Passw0rd',
        ).expect(401);
        expect((late.body as { message: string }).message).toBe(
          (wrong.body as { message: string }).message,
        );
      },
    );

    it.each([
      ['change', 'after'],
      ['change', 'before'],
      ['reset', 'after'],
      ['reset', 'before'],
    ] as const)(
      'registers no device for a log-in that checked the old password, when a password %s commits %s the log-in tries',
      async (kind, order) => {
        const { user, auth } = await account(`device-race-${kind}-${order}`);
        const accessToken = auth.Authorization.slice('Bearer '.length);
        const verificationToken =
          kind === 'reset' ? await resetToken(user) : undefined;
        const verification = ctx.app.get(VerificationService);
        const invalidateAll = verification.invalidateAll.bind(verification);
        let txHeld!: () => void;
        const changeUncommitted = new Promise<void>((r) => (txHeld = r));
        let commit!: () => void;
        const committed = new Promise<void>((r) => (commit = r));
        const hold = holdNextPasswordCheck();
        // 'before': the change has removed the devices but not committed when the log-in goes on.
        const txSpy =
          order === 'before'
            ? vi
                .spyOn(verification, 'invalidateAll')
                .mockImplementationOnce(async (manager, userId) => {
                  await invalidateAll(manager, userId);
                  txHeld();
                  await committed;
                })
            : undefined;

        try {
          const raced = http()
            .post(api('/auth/log-in'))
            .send({
              email: user.email,
              password: 'Passw0rd',
              fcmToken: `raced-${user.id}`,
            })
            .then((res) => res);
          await hold.passwordChecked;

          if (order === 'after') {
            await commitPassword(kind, user, accessToken, verificationToken);
            hold.release();
            expect((await raced).status).toBe(201);
          } else {
            const change = commitPassword(
              kind,
              user,
              accessToken,
              verificationToken,
            );
            await changeUncommitted;
            hold.release();
            // Without the version check the log-in stores its device here, before the commit.
            await Promise.race([
              raced,
              new Promise((resolve) => setTimeout(resolve, 1000)),
            ]);
            commit();
            await change;
            expect((await raced).status).toBe(201);
          }

          expect(await fcmTokensOf(ctx, user.id)).toEqual([]);
        } finally {
          commit();
          hold.restore();
          txSpy?.mockRestore();
        }

        await http()
          .post(api('/auth/log-in'))
          .send({
            email: user.email,
            password: 'Changed-Passw0rd',
            fcmToken: `phone-${user.id}`,
          })
          .expect(201);
        expect(await fcmTokensOf(ctx, user.id)).toEqual([`phone-${user.id}`]);
      },
    );
  });

  describe('push devices', () => {
    const logInWithDevice = (
      email: string,
      fcmToken: string,
      password = 'Passw0rd',
    ) =>
      http()
        .post(api('/auth/log-in'))
        .send({ email, password, fcmToken })
        .expect(201);

    it('a password change removes every device of the user, and a new log-in registers again', async () => {
      const { user } = await account('devices-change');
      await logInWithDevice(user.email!, `phone-${user.id}`);
      const { accessToken } = (
        (await logInWithDevice(user.email!, `tablet-${user.id}`)).body as {
          data: Tokens;
        }
      ).data;
      const other = await account('devices-other');
      await logInWithDevice(other.user.email!, `phone-${other.user.id}`);

      await http()
        .patch(api('/update-password'))
        .set(bearer(accessToken))
        .send({
          currentPassword: 'Passw0rd',
          newPassword: 'Changed-Passw0rd',
          newPasswordConfirm: 'Changed-Passw0rd',
        })
        .expect(200);

      expect(await fcmTokensOf(ctx, user.id)).toEqual([]);
      expect(await fcmTokensOf(ctx, other.user.id)).toEqual([
        `phone-${other.user.id}`,
      ]);
      await logInWithDevice(
        user.email!,
        `phone-${user.id}`,
        'Changed-Passw0rd',
      );
      expect(await fcmTokensOf(ctx, user.id)).toEqual([`phone-${user.id}`]);
    });

    it('a password reset removes every device of the user', async () => {
      const { user } = await account('devices-reset');
      await logInWithDevice(user.email!, `phone-${user.id}`);

      await resetPassword(user, await resetToken(user)).expect(200);

      expect(await fcmTokensOf(ctx, user.id)).toEqual([]);
    });

    it('keeps the devices when the reset transaction rolls back', async () => {
      const { user } = await account('devices-rollback');
      await logInWithDevice(user.email!, `phone-${user.id}`);
      const token = await resetToken(user);
      const verification = ctx.app.get(VerificationService);
      const failure = vi
        .spyOn(verification, 'invalidateAll')
        .mockRejectedValueOnce(new Error('simulated failure'));

      await resetPassword(user, token).expect(500);
      failure.mockRestore();

      expect(await fcmTokensOf(ctx, user.id)).toEqual([`phone-${user.id}`]);
      await logIn(user.email!).expect(201);
      // The token was not spent either, so the reset can be retried.
      await resetPassword(user, token).expect(200);
      expect(await fcmTokensOf(ctx, user.id)).toEqual([]);
    });

    it('an email change keeps the devices', async () => {
      const { user } = await account('devices-email');
      const { accessToken } = (
        (await logInWithDevice(user.email!, `phone-${user.id}`)).body as {
          data: Tokens;
        }
      ).data;
      const auth = bearer(accessToken);
      const target = newAddress('devices-email');

      await changeEmail(auth, await emailToken(auth, target)).expect(200);

      expect(await fcmTokensOf(ctx, user.id)).toEqual([`phone-${user.id}`]);
    });

    const logIn = (email: string) =>
      http().post(api('/auth/log-in')).send({ email, password: 'Passw0rd' });
  });

  describe('public reset route timing', () => {
    const MIN_MS = 500;
    const timed = async (
      send: () => request.Test,
      status: number,
    ): Promise<number> => {
      const started = performance.now();
      await send().expect(status);
      return performance.now() - started;
    };
    const reset = (email: string, verificationToken: string) =>
      http().put(api('/forget-password/reset-password')).send({
        email,
        verificationToken,
        newPassword: 'Changed-Passw0rd',
        confirmNewPassword: 'Changed-Passw0rd',
      });

    it.each([
      ['a known address', true],
      ['an unknown address', false],
    ])('answers every route for %s after at least 500 ms', async (_, known) => {
      const email = known
        ? (await account('timing')).user.email!
        : `nobody-${++seq}@user.test`;
      const wrongToken = 'x'.repeat(43);

      const durations = [
        await timed(
          () =>
            http()
              .post(api('/forget-password/send-reset-code'))
              .send({ email }),
          201,
        ),
        await timed(
          () =>
            http()
              .post(api('/forget-password/resend-reset-code'))
              .send({ email }),
          201,
        ),
        await timed(
          () =>
            http()
              .post(api('/forget-password/verify-reset-code'))
              .send({ email, resetCode: '000000' }),
          401,
        ),
        await timed(() => reset(email, wrongToken), 400),
      ];

      for (const duration of durations) {
        expect(duration).toBeGreaterThanOrEqual(MIN_MS);
      }
    });

    it('answers a successful verification and reset after at least 500 ms', async () => {
      const { user } = await account('timing-ok');
      await http()
        .post(api('/forget-password/send-reset-code'))
        .send({ email: user.email })
        .expect(201);
      const mail = await waitFor(() =>
        Promise.resolve(
          ctx.mailbox.find({ to: user.email!, template: 'reset-code' }),
        ),
      );

      const started = performance.now();
      const res = await http()
        .post(api('/forget-password/verify-reset-code'))
        .send({ email: user.email, resetCode: codeIn(mail.text!) })
        .expect(201);
      const verified = performance.now() - started;
      const { verificationToken } = res.body as { verificationToken: string };
      const resetDone = await timed(
        () => reset(user.email!, verificationToken),
        200,
      );

      expect(verified).toBeGreaterThanOrEqual(MIN_MS);
      expect(resetDone).toBeGreaterThanOrEqual(MIN_MS);
    });

    it('answers invalid bodies after at least 500 ms too', async () => {
      const durations = [
        await timed(
          () =>
            http()
              .post(api('/forget-password/send-reset-code'))
              .send({ email: 'not-an-email' }),
          400,
        ),
        await timed(
          () =>
            http()
              .post(api('/forget-password/verify-reset-code'))
              .send({ email: 'a@user.test', resetCode: 'abc' }),
          400,
        ),
        await timed(
          () =>
            http()
              .put(api('/forget-password/reset-password'))
              .send({ email: 'a@user.test' }),
          400,
        ),
      ];

      for (const duration of durations) {
        expect(duration).toBeGreaterThanOrEqual(MIN_MS);
      }
    });
  });

  describe('email change codes and tokens', () => {
    const verifyEmail = (auth: Auth, code: string) =>
      http()
        .post(api('/profile/me/verify-email-code'))
        .set(auth)
        .send({ code });
    const pendingRow = (user: User) => ({
      userId: user.id,
      purpose: 'email-change' as const,
    });

    it('invalidates the code after 5 wrong attempts', async () => {
      const { auth } = await account('change-guess');
      const target = newAddress('change-guess');
      await requestEmailChange(auth, target).expect(201);
      const code = await emailCode(target);
      const wrong = code === '000000' ? '111111' : '000000';

      for (let i = 0; i < 5; i++) {
        await verifyEmail(auth, wrong).expect(401);
      }
      // The route allows 5 calls a minute; the next one is about the code, not the limit.
      await resetRateLimits(ctx.app.get(CacheService));

      await verifyEmail(auth, code).expect(401);
    });

    it('refuses an expired code', async () => {
      const { user, auth } = await account('change-code-expired');
      const target = newAddress('change-code-expired');
      await requestEmailChange(auth, target).expect(201);
      const code = await emailCode(target);
      await ctx.dataSource
        .getRepository(VerificationCode)
        .update(pendingRow(user), { expiresAt: new Date(Date.now() - 1000) });

      await verifyEmail(auth, code).expect(401);
    });

    it('refuses an expired token', async () => {
      const { user, auth } = await account('change-token-expired');
      const target = newAddress('change-token-expired');
      const token = await emailToken(auth, target);
      await ctx.dataSource
        .getRepository(VerificationCode)
        .update(pendingRow(user), {
          tokenExpiresAt: new Date(Date.now() - 1000),
        });

      await changeEmail(auth, token).expect(400);
      expect(await emailOf(user)).toBe(user.email);
    });
  });

  // Each round fires concurrent requests for one user. Earlier requests are moved 3 minutes back
  // between rounds, past the cooldown but inside the hour.
  describe('concurrent code requests', () => {
    const CONCURRENT = 4;
    const requestCount = async (user: User, purpose: string) =>
      (
        (await ctx.dataSource.query(
          `SELECT count(*)::int AS n FROM verification_requests WHERE user_id = $1 AND purpose = $2`,
          [user.id, purpose],
        )) as { n: number }[]
      )[0].n;
    const pastCooldown = async (user: User) => {
      await ctx.dataSource.query(
        `UPDATE verification_requests SET requested_at = requested_at - interval '3 minutes' WHERE user_id = $1`,
        [user.id],
      );
      await resetRateLimits(ctx.app.get(CacheService));
    };
    const mailsArrive = (count: () => number, expected: number) =>
      waitFor(() => Promise.resolve(count() >= expected ? count() : undefined));
    const settle = () => new Promise((resolve) => setTimeout(resolve, 1500));

    it('accepts one email-change request per round and none past 5 an hour', async () => {
      const { user, auth } = await account('concurrent-email');
      const targets: string[] = [];
      const sent = () =>
        targets.reduce((n, target) => n + emailCodeMails(target).length, 0);
      const round = () =>
        Promise.all(
          Array.from({ length: CONCURRENT }, () => {
            const target = newAddress('concurrent-email');
            targets.push(target);
            return requestEmailChange(auth, target);
          }),
        );

      for (let accepted = 1; accepted <= 5; accepted++) {
        const statuses = (await round())
          .map((res) => res.status)
          .sort((a, b) => a - b);
        expect(statuses).toEqual([201, 429, 429, 429]);
        expect(await requestCount(user, 'email-change')).toBe(accepted);
        await mailsArrive(sent, accepted);
        await pastCooldown(user);
      }

      const statuses = (await round()).map((res) => res.status);
      expect(statuses).toEqual([429, 429, 429, 429]);
      expect(await requestCount(user, 'email-change')).toBe(5);
      await settle();
      expect(sent()).toBe(5);
    });

    it('records one reset request per round and none past 5 an hour, with the same answer to all', async () => {
      const { user } = await account('concurrent-reset');
      const sent = () =>
        ctx.mailbox.filter({ to: user.email!, template: 'reset-code' }).length;
      const round = () =>
        Promise.all(
          Array.from({ length: CONCURRENT }, () =>
            http()
              .post(api('/forget-password/send-reset-code'))
              .send({ email: user.email }),
          ),
        );

      for (let accepted = 1; accepted <= 5; accepted++) {
        const statuses = (await round()).map((res) => res.status);
        expect(statuses).toEqual([201, 201, 201, 201]);
        expect(await requestCount(user, 'password-reset')).toBe(accepted);
        await mailsArrive(sent, accepted);
        await pastCooldown(user);
      }

      const statuses = (await round()).map((res) => res.status);
      expect(statuses).toEqual([201, 201, 201, 201]);
      expect(await requestCount(user, 'password-reset')).toBe(5);
      await settle();
      expect(sent()).toBe(5);
    });
  });

  // Every row the outbox stores is copied by a trigger, because delivered rows are deleted.
  describe('secrets in outbox rows and error bodies', () => {
    beforeAll(async () => {
      await ctx.dataSource.query(
        `CREATE TABLE e2e_outbox_rows (topic text, payload jsonb, headers jsonb)`,
      );
      await ctx.dataSource.query(
        `CREATE FUNCTION e2e_copy_outbox_row() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO e2e_outbox_rows VALUES (NEW.topic, NEW.payload, NEW.headers); RETURN NEW; END $$`,
      );
      await ctx.dataSource.query(
        `CREATE TRIGGER e2e_copy_outbox_row AFTER INSERT ON nest_outbox.messages FOR EACH ROW EXECUTE FUNCTION e2e_copy_outbox_row()`,
      );
    });

    afterAll(async () => {
      await ctx.dataSource.query(
        `DROP TRIGGER IF EXISTS e2e_copy_outbox_row ON nest_outbox.messages`,
      );
      await ctx.dataSource.query(`DROP FUNCTION IF EXISTS e2e_copy_outbox_row`);
      await ctx.dataSource.query(`DROP TABLE IF EXISTS e2e_outbox_rows`);
    });

    const expectNoSecrets = (text: string, secrets: string[]) => {
      for (const secret of secrets) {
        const found = /^\d{6}$/.test(secret)
          ? new RegExp(`(?<!\\d)${secret}(?!\\d)`).test(text)
          : text.includes(secret);
        expect(found, `a secret appears in: ${text}`).toBe(false);
      }
    };
    const envSecrets = () => [
      process.env.JWT_SECRET!,
      process.env.OTP_HMAC_SECRET!,
    ];

    it('keeps codes, tokens, passwords and secrets out of both flows', async () => {
      const { user, auth } = await account('secrets');
      const { accessToken } = await tokensFor(ctx, user);
      const target = newAddress('secrets');
      // Well formed, so it reaches the services rather than stopping at validation.
      const forged = randomBytes(32).toString('base64url');
      const errors: string[] = [];
      const failed = async (res: request.Test, status: number) =>
        errors.push(JSON.stringify((await res.expect(status)).body));

      // Email change.
      await failed(
        http()
          .post(api('/profile/me/send-email-code'))
          .set(auth)
          .send({ newEmail: target, currentPassword: 'Wrong-Passw0rd' }),
        401,
      );
      await failed(requestEmailChange(auth, user.email!), 400);
      await requestEmailChange(auth, target).expect(201);
      const emailCodeValue = await emailCode(target);
      await failed(
        http()
          .post(api('/profile/me/verify-email-code'))
          .set(auth)
          .send({ code: emailCodeValue === '000000' ? '111111' : '000000' }),
        401,
      );
      const verified = await http()
        .post(api('/profile/me/verify-email-code'))
        .set(auth)
        .send({ code: emailCodeValue })
        .expect(201);
      const emailTok = (verified.body as { verificationToken: string })
        .verificationToken;
      await failed(changeEmail(auth, `${emailTok}x`), 400);
      await failed(changeEmail(auth, forged), 400);
      await failed(
        http()
          .put(api('/profile/me/change-email'))
          .set(auth)
          .send({ verificationToken: emailTok, extra: emailTok }),
        400,
      );
      await changeEmail(auth, emailTok).expect(200);
      await waitFor(() =>
        Promise.resolve(
          ctx.mailbox.find({ to: user.email!, template: 'email-changed' }),
        ),
      );
      await resetRateLimits(ctx.app.get(CacheService));

      // Password reset, on the new address.
      await http()
        .post(api('/forget-password/send-reset-code'))
        .send({ email: target })
        .expect(201);
      const resetMail = await waitFor(() =>
        Promise.resolve(
          ctx.mailbox.find({ to: target, template: 'reset-code' }),
        ),
      );
      const resetCode = codeIn(resetMail.text!);
      await failed(
        http()
          .post(api('/forget-password/verify-reset-code'))
          .send({
            email: target,
            resetCode: resetCode === '000000' ? '111111' : '000000',
          }),
        401,
      );
      const resetVerified = await http()
        .post(api('/forget-password/verify-reset-code'))
        .send({ email: target, resetCode })
        .expect(201);
      const resetTok = (resetVerified.body as { verificationToken: string })
        .verificationToken;
      await resetRateLimits(ctx.app.get(CacheService));
      await failed(
        http().put(api('/forget-password/reset-password')).send({
          email: target,
          verificationToken: resetTok,
          newPassword: 'Changed-Passw0rd',
          confirmNewPassword: 'Other-Passw0rd',
        }),
        400,
      );
      await failed(
        http().put(api('/forget-password/reset-password')).send({
          email: target,
          verificationToken: resetTok,
          newPassword: 'Qz7',
          confirmNewPassword: 'Qz7',
        }),
        400,
      );
      await failed(
        http()
          .put(api('/forget-password/reset-password'))
          .send({
            email: target,
            verificationToken: `${resetTok}x`,
            newPassword: 'Changed-Passw0rd',
            confirmNewPassword: 'Changed-Passw0rd',
          }),
        400,
      );
      await failed(
        http().put(api('/forget-password/reset-password')).send({
          email: target,
          verificationToken: forged,
          newPassword: 'Changed-Passw0rd',
          confirmNewPassword: 'Changed-Passw0rd',
        }),
        400,
      );
      await http()
        .put(api('/forget-password/reset-password'))
        .send({
          email: target,
          verificationToken: resetTok,
          newPassword: 'Changed-Passw0rd',
          confirmNewPassword: 'Changed-Passw0rd',
        })
        .expect(200);

      const rows = (await ctx.dataSource.query(
        `SELECT topic, payload, headers FROM e2e_outbox_rows`,
      )) as { topic: string }[];
      expect(rows.map((row) => row.topic).sort()).toEqual([
        'password.reset-code-requested',
        'profile.email-change-code-requested',
        'profile.email-changed',
      ]);
      expect(errors).toHaveLength(11);
      const secrets = [
        emailCodeValue,
        resetCode,
        emailTok,
        resetTok,
        forged,
        accessToken,
        'Passw0rd',
        'Wrong-Passw0rd',
        'Changed-Passw0rd',
        'Other-Passw0rd',
        'Qz7',
        ...envSecrets(),
      ];
      expectNoSecrets(JSON.stringify(rows), secrets);
      for (const body of errors) {
        expectNoSecrets(body, secrets);
      }
    });
  });

  // A handshake whose token was checked just before a change commits has not joined its rooms
  // yet, so the change's disconnect cannot reach it.
  describe('late socket handshakes', () => {
    let rootAuth: Auth;
    beforeAll(async () => {
      rootAuth = bearer(
        (await tokensFor(ctx, await superAdminFor(ctx))).accessToken,
      );
    });

    const connect = (accessToken: string) =>
      io(ctx.url.replace('[::1]', '127.0.0.1'), {
        auth: { token: accessToken },
        transports: ['websocket'],
        reconnection: false,
        forceNew: true,
      });
    const socketsIn = async (room: string) =>
      (await ctx.app.get(SocketGateway).server.in(room).fetchSockets()).length;
    // Holds the next token check, the handshake's, after it accepted the token.
    const holdNextHandshake = () => {
      const provider = ctx.app.get(JwtAuth, { strict: false });
      const validate = provider.validate.bind(provider);
      let checked!: () => void;
      const accepted = new Promise<void>((r) => (checked = r));
      let release!: () => void;
      const released = new Promise<void>((r) => (release = r));
      const spy = vi
        .spyOn(provider, 'validate')
        .mockImplementationOnce(async (claims) => {
          const user = await validate(claims);
          checked();
          await released;
          return user;
        });
      return {
        accepted,
        release,
        restore: () => {
          release();
          spy.mockRestore();
        },
      };
    };
    const ok = (res: request.Response) => expect(res.status).toBeLessThan(300);

    type Target = { user: User; accessToken: string; resetTok?: string };
    it.each<[string, (target: Target) => Promise<unknown>]>([
      [
        'a password change',
        ({ accessToken }) =>
          http()
            .patch(api('/update-password'))
            .set(bearer(accessToken))
            .send({
              currentPassword: 'Passw0rd',
              newPassword: 'Changed-Passw0rd',
              newPasswordConfirm: 'Changed-Passw0rd',
            })
            .expect(200),
      ],
      [
        'a password reset',
        ({ user, resetTok }) => resetPassword(user, resetTok!).expect(200),
      ],
      [
        'a deactivation',
        ({ user }) =>
          http()
            .patch(api(`/admin-dashboard/deactivate/${user.id}`))
            .set(rootAuth)
            .expect(ok),
      ],
      [
        'a company suspension',
        ({ user }) =>
          http()
            .patch(api(`/companies/deactivate/${user.companyId}`))
            .set(rootAuth)
            .expect(ok),
      ],
      [
        'a role change',
        ({ user }) =>
          http()
            .patch(api(`/admin-dashboard/${user.id}`))
            .set(rootAuth)
            .send({ role: 'admin' })
            .expect(ok),
      ],
    ])(
      'does not keep a socket accepted just before %s',
      async (event, commit) => {
        const own = await createCompany(ctx, `late-socket-${++seq}`);
        const user = await createUser(
          ctx,
          `late-socket-${seq}`,
          'user',
          own.id,
        );
        const { accessToken } = await tokensFor(ctx, user);
        const resetTok =
          event === 'a password reset' ? await resetToken(user) : undefined;
        const hold = holdNextHandshake();
        const socket = connect(accessToken);
        const disconnected = new Promise<string>((resolve) =>
          socket.on('disconnect', resolve),
        );

        try {
          await hold.accepted;
          await commit({ user, accessToken, resetTok });
          // Lets the change's disconnect finish everywhere before the handshake goes on.
          await new Promise((resolve) => setTimeout(resolve, 1000));
          hold.release();

          const outcome = await Promise.race([
            disconnected,
            new Promise((resolve) => setTimeout(resolve, 3000, 'still open')),
          ]);
          expect(outcome).toBe('io server disconnect');
          expect(await socketsIn(getUserRoom(user.id))).toBe(0);
          expect(await socketsIn(getRoleRoom('user', own.id))).toBe(0);
        } finally {
          hold.restore();
          socket.close();
        }
      },
    );

    it('keeps a normal connection open, answering and in its rooms', async () => {
      const { user } = await account('socket-normal');
      const socket = connect((await tokensFor(ctx, user)).accessToken);
      let disconnected = false;
      socket.on('disconnect', () => (disconnected = true));
      try {
        await new Promise<void>((resolve, reject) => {
          socket.on('connect', () => resolve());
          socket.on('connect_error', reject);
        });
        await new Promise((resolve) => setTimeout(resolve, 500));
        const pong = new Promise<{ message: string }>((resolve) =>
          socket.once(SOCKET_EVENTS.PONG, resolve),
        );
        socket.emit(SOCKET_EVENTS.PING);

        expect((await pong).message).toBe('pong');
        expect(disconnected).toBe(false);
        expect(await socketsIn(getUserRoom(user.id))).toBe(1);
        expect(await socketsIn(getRoleRoom('user', company.id))).toBe(1);
      } finally {
        socket.close();
      }
    });
  });

  describe('email casing', () => {
    let rootToken: string;
    beforeAll(async () => {
      rootToken = (await tokensFor(ctx, await superAdminFor(ctx))).accessToken;
    });
    const createAccount = (email: string) =>
      http().post(api('/admin-dashboard')).set(bearer(rootToken)).send({
        name: 'Casing',
        email,
        password: 'Passw0rd1',
        passwordConfirmation: 'Passw0rd1',
        role: 'user',
        companyId: company.id,
      });
    const shout = (email: string) => email.toUpperCase();

    it('signs in and resets the password with any casing of the address', async () => {
      const { user } = await account('casing-reset');

      await http()
        .post(api('/auth/log-in'))
        .send({ email: ` ${shout(user.email!)} `, password: 'Passw0rd' })
        .expect(201);

      await http()
        .post(api('/forget-password/send-reset-code'))
        .send({ email: shout(user.email!) })
        .expect(201);
      const mail = await waitFor(() =>
        Promise.resolve(
          ctx.mailbox.find({ to: user.email!, template: 'reset-code' }),
        ),
      );
      const verified = await http()
        .post(api('/forget-password/verify-reset-code'))
        .send({ email: shout(user.email!), resetCode: codeIn(mail.text!) })
        .expect(201);
      await http()
        .put(api('/forget-password/reset-password'))
        .send({
          email: shout(user.email!),
          verificationToken: (verified.body as { verificationToken: string })
            .verificationToken,
          newPassword: 'Changed-Passw0rd',
          confirmNewPassword: 'Changed-Passw0rd',
        })
        .expect(200);
    });

    it('stores an address typed in capitals in lowercase and refuses it again in any casing', async () => {
      const typed = `Mixed.Case-${++seq}-${Date.now()}@Example.TEST`;

      const created = await createAccount(typed).expect(201);
      await createAccount(typed.toLowerCase()).expect(400);
      await createAccount(shout(typed)).expect(400);

      const id = (created.body as { data: { id: string } }).data.id;
      expect(
        (await ctx.dataSource.getRepository(User).findOneByOrFail({ id }))
          .email,
      ).toBe(typed.toLowerCase());
      await http()
        .post(api('/auth/log-in'))
        .send({ email: typed, password: 'Passw0rd1' })
        .expect(201);
    });

    it('creates one account when the same address arrives twice at once in different casing', async () => {
      const typed = `race-${++seq}-${Date.now()}@example.test`;

      const results = await Promise.all([
        createAccount(typed),
        createAccount(shout(typed)),
      ]);

      expect(results.map((res) => res.status).sort((a, b) => a - b)).toEqual([
        201, 400,
      ]);
    });

    it('refuses an email change to the own address or a taken one in other casing', async () => {
      const { user, auth } = await account('casing-same');
      const other = await account('casing-other');

      await requestEmailChange(auth, shout(user.email!)).expect(400);
      await requestEmailChange(auth, shout(other.user.email!)).expect(400);
    });

    it('lets one of two accounts claim an address at once in different casing', async () => {
      const first = await account('claim-first');
      const second = await account('claim-second');
      const target = newAddress('claim');
      const firstToken = await emailToken(first.auth, shout(target));
      const secondToken = await emailToken(second.auth, target);

      const results = await Promise.all([
        changeEmail(first.auth, firstToken),
        changeEmail(second.auth, secondToken),
      ]);

      expect(results.map((res) => res.status).sort((a, b) => a - b)).toEqual([
        200, 400,
      ]);
      const owners = await ctx.dataSource
        .getRepository(User)
        .countBy({ email: target });
      expect(owners).toBe(1);
    });

    it('keeps a second account off an address in any casing in the database itself', async () => {
      const { user } = await account('casing-db');

      await expect(
        ctx.dataSource.query(
          `INSERT INTO users (name, email, password, role) VALUES ('Dup', $1, 'x', 'user')`,
          [shout(user.email!)],
        ),
      ).rejects.toThrow(/users_email_lower_idx/);
    });
  });
});
