import request from 'supertest';
import { io, Socket } from 'socket.io-client';
import { User } from '../src/modules/identity/entities/user.entity.js';
import { Company } from '../src/modules/identity/entities/company.entity.js';
import { Notification } from '../src/modules/notifications/entities/notification.entity.js';
import { NotificationsService } from '../src/modules/notifications/notifications.service.js';
import { NotificationsRepository } from '../src/modules/notifications/repository/notifications.repository.js';
import { UsersRepository } from '../src/modules/identity/users/repository/users.repository.js';
import { passwordVersionOf } from '../src/modules/identity/auth/session-validation.js';
import { SOCKET_EVENTS } from '../src/shared/socket/constants/socket.constants.js';
import {
  createCompany,
  createE2eApp,
  fcmTokensOf,
  createUser,
  E2eContext,
  tokensFor,
  waitFor,
  superAdminFor,
} from './e2e-app.js';

describe('Outbox delivery (e2e)', () => {
  let ctx: E2eContext;
  let companyA: Company;
  let companyB: Company;
  let superAdmin: User;
  let userA: User;
  let userB: User;
  const sockets: Socket[] = [];

  const api = (path: string) => `/api/v1${path}`;

  const connect = async (user: User) => {
    const { accessToken } = await tokensFor(ctx, user);
    const socket = io(ctx.url.replace('[::1]', '127.0.0.1'), {
      auth: { token: accessToken },
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
    });
    sockets.push(socket);
    await new Promise<void>((resolve, reject) => {
      socket.on('connect', () => resolve());
      socket.on('connect_error', reject);
    });
    const received: { id: string }[] = [];
    socket.on(SOCKET_EVENTS.NEW_NOTIFICATION, (payload: { id: string }) =>
      received.push(payload),
    );
    return received;
  };

  const pendingMessages = async (notificationId: string) => {
    const rows: unknown[] = await ctx.dataSource.query(
      `SELECT 1 FROM nest_outbox.messages WHERE payload->>'notificationId' = $1`,
      [notificationId],
    );
    return rows.length;
  };

  beforeAll(async () => {
    ctx = await createE2eApp();
    companyA = await createCompany(ctx, 'outbox-a');
    companyB = await createCompany(ctx, 'outbox-b');
    superAdmin = await superAdminFor(ctx);
    userA = await createUser(ctx, 'outbox-user-a', 'user', companyA.id);
    userB = await createUser(ctx, 'outbox-user-b', 'user', companyB.id);
  });

  afterAll(async () => {
    sockets.forEach((socket) => socket.close());
    await ctx?.app.close();
  });

  it('delivers a sent notification to the recipient socket after commit', async () => {
    const received = await connect(userA);
    const { accessToken } = await tokensFor(ctx, superAdmin);

    const res = await request(ctx.app.getHttpServer())
      .post(api('/notifications/send'))
      .send({ title: 'Queued', message: 'Hello', toUser: [userA.id] })
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(201);
    const id = (res.body as { data: { id: string } }).data.id;

    const delivered = await waitFor(async () =>
      received.find((n) => n.id === id),
    );
    expect(delivered).toMatchObject({ id, title: 'Queued' });
    await waitFor(async () =>
      (await pendingMessages(id)) === 0 ? true : undefined,
    );

    const inbox: { consumer: string }[] = await ctx.dataSource.query(
      `SELECT i.consumer FROM nest_outbox.inbox i ORDER BY i.consumer`,
    );
    expect(inbox.map((row) => row.consumer)).toEqual(
      expect.arrayContaining(['notification-push', 'notification-socket']),
    );
  });

  it('resolves recipients within the notification company only', async () => {
    const receivedA = await connect(userA);
    const receivedB = await connect(userB);

    const sent = await ctx.app
      .get(NotificationsService)
      .createAndSendNotification(
        {
          title: 'Company wide',
          message: 'Only A',
          toRole: ['user'],
          toUser: [userB.id],
        },
        superAdmin.id,
        companyA.id,
      );

    await waitFor(async () => receivedA.find((n) => n.id === sent.id));
    await waitFor(async () =>
      (await pendingMessages(sent.id)) === 0 ? true : undefined,
    );
    expect(receivedB.find((n) => n.id === sent.id)).toBeUndefined();
  });

  it('keeps no notification when the outbox write fails', async () => {
    const title = `rollback-${Date.now()}`;

    await expect(
      ctx.app
        .get(NotificationsRepository)
        .createWithTargets(
          { title, message: 'x' },
          { toUser: [], toRole: [] },
          () => {
            throw new Error('outbox down');
          },
        ),
    ).rejects.toThrow('outbox down');

    await expect(
      ctx.dataSource.getRepository(Notification).countBy({ title }),
    ).resolves.toBe(0);
  });

  it('sends the welcome email through the outbox after user creation', async () => {
    const email = `welcome-${Date.now()}@user.test`;
    const { accessToken } = await tokensFor(ctx, superAdmin);

    const res = await request(ctx.app.getHttpServer())
      .post(api('/admin-dashboard'))
      .send({
        name: 'Welcome',
        email,
        password: 'Passw0rd',
        passwordConfirmation: 'Passw0rd',
        role: 'user',
        companyId: companyA.id,
      })
      .set({ Authorization: `Bearer ${accessToken}` })
      .expect(201);
    const userId = (res.body as { data: { id: string } }).data.id;

    const mail = await waitFor(async () =>
      Promise.resolve(ctx.mailbox.find({ to: email })),
    );
    expect(mail.subject).toBe('Welcome to Backend API!');

    const stored: { payload: unknown }[] = await ctx.dataSource.query(
      `SELECT payload FROM nest_outbox.messages WHERE topic = 'user.created' AND payload->>'userId' = $1`,
      [userId],
    );
    expect(stored).toEqual([]);
  });

  it.each([
    ['ar', 'مرحبًا بك في Backend API!', '<html lang="ar" dir="rtl">'],
    [
      'ar-EG,en;q=0.5',
      'مرحبًا بك في Backend API!',
      '<html lang="ar" dir="rtl">',
    ],
    ['fr', 'Welcome to Backend API!', '<html lang="en">'],
  ])(
    'sends the welcome email in the language of the creating request (%s)',
    async (language, subject, html) => {
      const email = `welcome-${Date.now()}-${language.length}@user.test`;
      const { accessToken } = await tokensFor(ctx, superAdmin);

      await request(ctx.app.getHttpServer())
        .post(api('/admin-dashboard'))
        .send({
          name: 'Welcome',
          email,
          password: 'Passw0rd',
          passwordConfirmation: 'Passw0rd',
          role: 'user',
          companyId: companyA.id,
        })
        .set({
          Authorization: `Bearer ${accessToken}`,
          'Accept-Language': language,
        })
        .expect(201);

      const mail = await waitFor(async () =>
        Promise.resolve(ctx.mailbox.find({ to: email })),
      );
      expect(mail.subject).toBe(subject);
      expect(mail.html).toContain(html);
    },
  );

  it('queues no welcome email when user creation rolls back', async () => {
    const suspended = await createCompany(ctx, 'outbox-suspended');
    await ctx.dataSource
      .getRepository(Company)
      .update(suspended.id, { active: false });
    const { accessToken } = await tokensFor(ctx, superAdmin);
    const before: { count: string }[] = await ctx.dataSource.query(
      `SELECT count(*) FROM nest_outbox.messages WHERE topic = 'user.created'`,
    );

    const res = await request(ctx.app.getHttpServer())
      .post(api('/admin-dashboard'))
      .send({
        name: 'Never',
        email: `never-${Date.now()}@user.test`,
        password: 'Passw0rd',
        passwordConfirmation: 'Passw0rd',
        role: 'user',
        companyId: suspended.id,
      })
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(400);
    expect((res.body as { message: string }).message).toBe(
      'Company is suspended or does not exist',
    );

    const after: { count: string }[] = await ctx.dataSource.query(
      `SELECT count(*) FROM nest_outbox.messages WHERE topic = 'user.created'`,
    );
    expect(after[0].count).toBe(before[0].count);
  });

  it('removes only the given push tokens, for that user only', async () => {
    const users = ctx.app.get(UsersRepository);
    for (const token of ['a1', 'a2', 'a3']) {
      expect(
        await users.assignFcmToken(userA.id, token, passwordVersionOf(userA)),
      ).toBe(true);
    }
    expect(
      await users.assignFcmToken(userB.id, 'b1', passwordVersionOf(userB)),
    ).toBe(true);

    await users.removeFcmTokens(userA.id, ['a1', 'a3', 'b1', 'missing']);

    expect(await fcmTokensOf(ctx, userA.id)).toEqual(['a2']);
    expect(await fcmTokensOf(ctx, userB.id)).toEqual(['b1']);
  });
});
