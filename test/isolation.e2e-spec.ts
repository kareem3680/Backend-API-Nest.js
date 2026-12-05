import request from 'supertest';
import { io, Socket } from 'socket.io-client';
import * as bcrypt from 'bcryptjs';
import { User } from '../src/modules/identity/entities/user.entity.js';
import { Company } from '../src/modules/identity/entities/company.entity.js';
import { Notification } from '../src/modules/notifications/entities/notification.entity.js';
import { SESSION_ERRORS } from '../src/modules/identity/auth/session-validation.js';
import { SOCKET_EVENTS } from '../src/shared/socket/constants/socket.constants.js';
import {
  createCompany,
  createE2eApp,
  createUser,
  E2eContext,
  tokensFor,
  waitFor,
} from './e2e-app.js';

type Tokens = { accessToken: string; refreshToken: string };

describe('Security and isolation (e2e)', () => {
  let ctx: E2eContext;
  let companyA: Company;
  let companyB: Company;
  let superAdmin: User;
  let admin: User;
  let userA1: User;
  let userA2: User;
  let userB1: User;
  let tokens: Record<string, Tokens>;

  const api = (path: string) => `/api/v1${path}`;
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const listIds = (body: { data: { data: { id: string }[] } }) =>
    body.data.data.map((n) => n.id);

  beforeAll(async () => {
    ctx = await createE2eApp();
    companyA = await createCompany(ctx, 'company-a');
    companyB = await createCompany(ctx, 'company-b');
    superAdmin = await createUser(ctx, 'root', 'super-admin', null);
    admin = await createUser(ctx, 'admin', 'admin', null);
    userA1 = await createUser(ctx, 'a1', 'user', companyA.id);
    userA2 = await createUser(ctx, 'a2', 'user', companyA.id);
    userB1 = await createUser(ctx, 'b1', 'user', companyB.id);

    tokens = {};
    for (const user of [superAdmin, admin, userA1, userA2, userB1]) {
      tokens[user.id] = await tokensFor(ctx, user);
    }
  });

  afterAll(async () => {
    await ctx?.app.close();
  });

  describe('tokens', () => {
    it('rejects a refresh token used as a bearer token', async () => {
      await request(ctx.app.getHttpServer())
        .get(api('/profile/me'))
        .set(bearer(tokens[userA1.id].refreshToken))
        .expect(401);
    });

    it('accepts the access token', async () => {
      await request(ctx.app.getHttpServer())
        .get(api('/profile/me'))
        .set(bearer(tokens[userA1.id].accessToken))
        .expect(200);
    });

    it('rejects an access token at the refresh endpoint', async () => {
      await request(ctx.app.getHttpServer())
        .post(api('/auth/refresh'))
        .send({ refreshToken: tokens[userA1.id].accessToken })
        .expect(401);
    });

    it('issues an access token from the refresh token', async () => {
      await request(ctx.app.getHttpServer())
        .post(api('/auth/refresh'))
        .send({ refreshToken: tokens[userA1.id].refreshToken })
        .expect(201);
    });

    it('rotates the refresh token and ends the sign-in when a spent one is reused', async () => {
      const user = await createUser(ctx, 'rotate', 'user', companyA.id);
      const first = await tokensFor(ctx, user);
      const refresh = (refreshToken: string) =>
        request(ctx.app.getHttpServer())
          .post(api('/auth/refresh'))
          .send({ refreshToken });

      const rotated = await refresh(first.refreshToken).expect(201);
      const next = (rotated.body as { data: Tokens }).data;
      expect(next.refreshToken).not.toBe(first.refreshToken);
      await request(ctx.app.getHttpServer())
        .get(api('/profile/me'))
        .set(bearer(next.accessToken))
        .expect(200);

      await refresh(first.refreshToken).expect(401);
      await refresh(next.refreshToken).expect(401);
    });
  });

  describe('SQL injection', () => {
    it('rejects SQL in sort from a tenant user', async () => {
      await request(ctx.app.getHttpServer())
        .get(api('/notifications'))
        .query({ sort: '(select case when 1=1 then pg_sleep(3) end)' })
        .set(bearer(tokens[userA1.id].accessToken))
        .expect(400);
    });

    it('rejects filtering on secret columns from an admin', async () => {
      await request(ctx.app.getHttpServer())
        .get(api('/admin-dashboard'))
        .query({ passwordResetCode: 'x' })
        .set(bearer(tokens[admin.id].accessToken))
        .expect(400);
    });
  });

  describe('account management', () => {
    it('stops an admin from changing the super admin', async () => {
      await request(ctx.app.getHttpServer())
        .patch(api(`/admin-dashboard/${superAdmin.id}`))
        .send({ role: 'user' })
        .set(bearer(tokens[admin.id].accessToken))
        .expect(403);
      await request(ctx.app.getHttpServer())
        .patch(api(`/admin-dashboard/deactivate/${superAdmin.id}`))
        .set(bearer(tokens[admin.id].accessToken))
        .expect(403);
    });

    it('stops an admin from granting the admin role', async () => {
      await request(ctx.app.getHttpServer())
        .patch(api(`/admin-dashboard/${userA2.id}`))
        .send({ role: 'admin' })
        .set(bearer(tokens[admin.id].accessToken))
        .expect(403);
    });

    it('blocks a deactivated user immediately', async () => {
      const victim = await createUser(ctx, 'deact', 'user', companyA.id);
      const victimTokens = await tokensFor(ctx, victim);

      await request(ctx.app.getHttpServer())
        .patch(api(`/admin-dashboard/deactivate/${victim.id}`))
        .set(bearer(tokens[superAdmin.id].accessToken))
        .expect(200);
      await request(ctx.app.getHttpServer())
        .get(api('/profile/me'))
        .set(bearer(victimTokens.accessToken))
        .expect(401);
    });

    it('revokes the refresh tokens of a deactivated user for good', async () => {
      const victim = await createUser(ctx, 'revoked', 'user', companyA.id);
      const victimTokens = await tokensFor(ctx, victim);
      const manage = (action: 'deactivate' | 'activate') =>
        request(ctx.app.getHttpServer())
          .patch(api(`/admin-dashboard/${action}/${victim.id}`))
          .set(bearer(tokens[superAdmin.id].accessToken))
          .expect(200);

      await manage('deactivate');
      await manage('activate');

      await request(ctx.app.getHttpServer())
        .post(api('/auth/refresh'))
        .send({ refreshToken: victimTokens.refreshToken })
        .expect(401);
    });
  });

  describe('notification isolation', () => {
    let directToA1: string;
    let directToB1: string;
    let roleInA: string;
    let roleInB: string;

    beforeAll(async () => {
      const send = async (toUser: string[]) => {
        const res = await request(ctx.app.getHttpServer())
          .post(api('/notifications/send'))
          .send({ title: 'Direct', message: 'Hello', toUser })
          .set(bearer(tokens[superAdmin.id].accessToken))
          .expect(201);
        return (res.body as { data: { id: string } }).data.id;
      };
      directToA1 = await send([userA1.id]);
      directToB1 = await send([userB1.id]);

      const repo = ctx.dataSource.getRepository(Notification);
      const roleNotification = (companyId: string) =>
        repo.save(
          repo.create({
            title: 'Role',
            message: 'Company wide',
            toRole: ['user'],
            toUser: [],
            companyId,
          }),
        );
      roleInA = (await roleNotification(companyA.id)).id;
      roleInB = (await roleNotification(companyB.id)).id;
    });

    it('lists only the tenant and user own notifications, under concurrency', async () => {
      const responses = await Promise.all(
        Array.from({ length: 20 }, (_, i) => {
          const user = i % 2 === 0 ? userA1 : userB1;
          return request(ctx.app.getHttpServer())
            .get(api('/notifications'))
            .query({ limit: 100 })
            .set(bearer(tokens[user.id].accessToken))
            .expect(200)
            .then((res) => ({ user, ids: listIds(res.body) }));
        }),
      );

      for (const { user, ids } of responses) {
        if (user === userA1) {
          expect(ids).toEqual(expect.arrayContaining([directToA1, roleInA]));
          expect(ids).not.toContain(directToB1);
          expect(ids).not.toContain(roleInB);
        } else {
          expect(ids).toEqual(expect.arrayContaining([directToB1, roleInB]));
          expect(ids).not.toContain(directToA1);
          expect(ids).not.toContain(roleInA);
        }
      }
    });

    it("does not let a user mark another user's notification", async () => {
      await request(ctx.app.getHttpServer())
        .patch(api(`/notifications/mark/${directToA1}`))
        .set(bearer(tokens[userB1.id].accessToken))
        .expect(404);
    });
  });

  describe('push token ownership', () => {
    it('moves a device token to the user who signs in on that device', async () => {
      const login = (user: User) =>
        request(ctx.app.getHttpServer())
          .post(api('/auth/log-in'))
          .send({
            email: user.email,
            password: 'Passw0rd',
            fcmToken: 'shared-device-token',
          })
          .expect(201);

      await login(userA1);
      await login(userB1);

      const repo = ctx.dataSource.getRepository(User);
      const a1 = await repo.findOneByOrFail({ id: userA1.id });
      const b1 = await repo.findOneByOrFail({ id: userB1.id });
      expect(a1.fcmTokens).not.toContain('shared-device-token');
      expect(b1.fcmTokens).toContain('shared-device-token');

      tokens[userA1.id] = await tokensFor(ctx, a1);
      tokens[userB1.id] = await tokensFor(ctx, b1);
    });
  });

  describe('password storage', () => {
    it('moves a legacy bcrypt hash to scrypt at sign-in', async () => {
      const legacy = await createUser(ctx, 'legacy', 'user', companyA.id);
      const users = ctx.dataSource.getRepository(User);
      await users.update(legacy.id, {
        password: await bcrypt.hash('Passw0rd', 8),
      });
      const storedHash = async () =>
        (
          await users.findOneOrFail({
            where: { id: legacy.id },
            select: { id: true, password: true },
          })
        ).password;
      const login = (password: string) =>
        request(ctx.app.getHttpServer())
          .post(api('/auth/log-in'))
          .send({ email: legacy.email, password });

      await login('wrong-1').expect(401);
      expect(await storedHash()).toMatch(/^\$2[aby]\$/);

      await login('Passw0rd').expect(201);
      expect(await storedHash()).toMatch(/^\$scrypt\$/);
      await login('Passw0rd').expect(201);
    });

    it('refuses to store a plaintext password', async () => {
      const users = ctx.dataSource.getRepository(User);

      await expect(
        users.save(
          users.create({
            name: 'plain',
            email: `plain-${Date.now()}@user.test`,
            password: 'Passw0rd',
            role: 'user',
            companyId: companyA.id,
          }),
        ),
      ).rejects.toThrow(/must be hashed/);
    });
  });

  describe('password reset', () => {
    it('answers unknown emails the same way and sends nothing', async () => {
      const res = await request(ctx.app.getHttpServer())
        .post(api('/forget-password/send-reset-code'))
        .send({ email: 'nobody@nowhere.test' })
        .expect(201);

      expect(res.body).toEqual({
        status: 'success',
        message: 'Reset code sent to your email',
      });
      expect(ctx.mailbox.find({ to: 'nobody@nowhere.test' })).toBeUndefined();
    });

    it("does not let one account's code verify another account", async () => {
      await request(ctx.app.getHttpServer())
        .post(api('/forget-password/send-reset-code'))
        .send({ email: userA2.email })
        .expect(201);
      const mail = await waitFor(() =>
        Promise.resolve(ctx.mailbox.find({ to: userA2.email! })),
      );
      const code = /is (\d{6})\./.exec(mail.text!)![1];

      await request(ctx.app.getHttpServer())
        .post(api('/forget-password/verify-reset-code'))
        .send({ email: userB1.email, resetCode: code })
        .expect(401);
      await request(ctx.app.getHttpServer())
        .put(api('/forget-password/reset-password'))
        .send({
          email: userB1.email,
          newPassword: 'Hijack1',
          confirmNewPassword: 'Hijack1',
        })
        .expect(400);

      await request(ctx.app.getHttpServer())
        .post(api('/forget-password/verify-reset-code'))
        .send({ email: userA2.email, resetCode: code })
        .expect(201);
      await request(ctx.app.getHttpServer())
        .put(api('/forget-password/reset-password'))
        .send({
          email: userA2.email,
          newPassword: 'NewPassw0rd',
          confirmNewPassword: 'NewPassw0rd',
        })
        .expect(200);
    });
  });

  describe('websocket sessions', () => {
    const connect = (token: string): Socket =>
      io(ctx.url.replace('[::1]', '127.0.0.1'), {
        auth: { token },
        transports: ['websocket'],
        reconnection: false,
        forceNew: true,
      });

    it('refuses a refresh token', async () => {
      const socket = connect(tokens[userB1.id].refreshToken);
      const error = await new Promise<Error>((resolve) =>
        socket.on('connect_error', resolve),
      );
      expect(error.message).toBe('Authentication failed');
      socket.close();
    });

    it('answers messages on an authenticated socket', async () => {
      const pinger = await createUser(ctx, 'pinger', 'user', companyA.id);
      const socket = connect((await tokensFor(ctx, pinger)).accessToken);
      await new Promise<void>((resolve, reject) => {
        socket.on('connect', () => resolve());
        socket.on('connect_error', reject);
      });

      const pong = new Promise<{ message: string }>((resolve) =>
        socket.on(SOCKET_EVENTS.PONG, resolve),
      );
      socket.emit(SOCKET_EVENTS.PING);

      expect((await pong).message).toBe('pong');
      socket.close();
    });

    it('refuses messages once the user is no longer allowed in', async () => {
      const user = await createUser(ctx, 'stale', 'user', companyA.id);
      const socket = connect((await tokensFor(ctx, user)).accessToken);
      await new Promise<void>((resolve, reject) => {
        socket.on('connect', () => resolve());
        socket.on('connect_error', reject);
      });
      await ctx.dataSource
        .getRepository(User)
        .update(user.id, { active: false });

      const failure = new Promise<{ status: string; message: string }>(
        (resolve) => socket.on('exception', resolve),
      );
      let ponged = false;
      socket.on(SOCKET_EVENTS.PONG, () => (ponged = true));
      socket.emit(SOCKET_EVENTS.PING);

      expect(await failure).toMatchObject({
        status: 'error',
        message: SESSION_ERRORS.DEACTIVATED,
      });
      expect(ponged).toBe(false);
      socket.close();
    });

    it('closes the socket and revokes refresh tokens when the user logs out', async () => {
      const socket = connect(tokens[userB1.id].accessToken);
      await new Promise<void>((resolve, reject) => {
        socket.on('connect', () => resolve());
        socket.on('connect_error', reject);
      });

      const disconnected = new Promise<string>((resolve) =>
        socket.on('disconnect', resolve),
      );
      await request(ctx.app.getHttpServer())
        .post(api('/auth/log-out'))
        .set(bearer(tokens[userB1.id].accessToken))
        .expect(201);

      expect(await disconnected).toBe('io server disconnect');
      await request(ctx.app.getHttpServer())
        .post(api('/auth/refresh'))
        .send({ refreshToken: tokens[userB1.id].refreshToken })
        .expect(401);
    });
  });
});
