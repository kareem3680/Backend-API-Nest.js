import request from 'supertest';
import { io, Socket } from 'socket.io-client';
import { SOCKET_EVENTS } from '../src/shared/socket/constants/socket.constants.js';
import { NotificationsRepository } from '../src/modules/notifications/repository/notifications.repository.js';
import { User } from '../src/modules/identity/entities/user.entity.js';
import { Company } from '../src/modules/identity/entities/company.entity.js';
import {
  createCompany,
  createE2eApp,
  createNotification,
  createUser,
  E2eContext,
  tokensFor,
} from './e2e-app.js';

// The client event marks a notification as read exactly as PATCH /notifications/mark/:id does.
describe('Notification socket events (e2e)', () => {
  let ctx: E2eContext;
  let company: Company;
  let owner: User;
  let ownerToken: string;
  let stranger: User;
  const sockets: Socket[] = [];

  const connect = async (user: User) => {
    const socket = io(ctx.url.replace('[::1]', '127.0.0.1'), {
      auth: { token: (await tokensFor(ctx, user)).accessToken },
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
    });
    sockets.push(socket);
    await new Promise<void>((resolve, reject) => {
      socket.on('connect', () => resolve());
      socket.on('connect_error', reject);
    });
    return socket;
  };
  // Settles on whichever comes: the acknowledgement or the exception event.
  const markAsRead = (socket: Socket, payload: unknown) =>
    new Promise<{ ack?: unknown; exception?: unknown }>((resolve) => {
      socket.once(SOCKET_EVENTS.EXCEPTION, (exception: unknown) =>
        resolve({ exception }),
      );
      socket.emit(SOCKET_EVENTS.NOTIFICATION_READ, payload, (ack: unknown) =>
        resolve({ ack }),
      );
    });
  const get = async (path: string) =>
    (
      (
        await request(ctx.app.getHttpServer())
          .get(`/api/v1/notifications${path}`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .expect(200)
      ).body as { data: never }
    ).data;
  const unread = async () => (await get('/unread/count')) as { count: number };

  beforeAll(async () => {
    ctx = await createE2eApp();
    company = await createCompany(ctx, 'socket-read');
    owner = await createUser(ctx, 'socket-owner', 'user', company.id);
    stranger = await createUser(ctx, 'socket-stranger', 'user', company.id);
    ownerToken = (await tokensFor(ctx, owner)).accessToken;
  });
  afterAll(async () => {
    sockets.forEach((socket) => socket.close());
    await ctx?.app.close();
  });
  afterEach(() => vi.restoreAllMocks());

  it('marks an own notification, answers like the HTTP route and tells the other devices', async () => {
    const [viaSocket, viaHttp] = [
      await createNotification(ctx, {}, { toUser: [owner.id] }),
      await createNotification(ctx, {}, { toUser: [owner.id] }),
    ];
    const socket = await connect(owner);
    const otherDevice = await connect(owner);
    const told = new Promise((resolve) =>
      otherDevice.once(SOCKET_EVENTS.NOTIFICATION_READ, resolve),
    );
    expect((await unread()).count).toBe(2);

    const { ack } = await markAsRead(socket, { notificationId: viaSocket.id });

    const http = await request(ctx.app.getHttpServer())
      .patch(`/api/v1/notifications/mark/${viaHttp.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const withoutIdentity = (body: unknown) => {
      const { data, ...rest } = body as { data: Record<string, unknown> };
      return {
        ...rest,
        data: { ...data, id: '', createdAt: '', updatedAt: '' },
      };
    };
    expect(withoutIdentity(ack)).toEqual(withoutIdentity(http.body));
    expect(ack).toMatchObject({ data: { id: viaSocket.id, status: 'read' } });
    expect(await told).toEqual({ notificationId: viaSocket.id });
    expect((await unread()).count).toBe(0);
  });

  it("refuses another user's notification and changes nothing", async () => {
    const notification = await createNotification(
      ctx,
      {},
      { toUser: [owner.id] },
    );
    const before = (await unread()).count;

    const { exception } = await markAsRead(await connect(stranger), {
      notificationId: notification.id,
    });

    expect(exception).toMatchObject({ code: 'NOT_FOUND', statusCode: 404 });
    expect((await unread()).count).toBe(before);
  });

  it.each([
    ['no payload', undefined],
    ['no id', {}],
    ['an id that is not a UUID', { notificationId: "1' OR 1=1" }],
    ['a payload that is not an object', 'text'],
  ])('refuses %s', async (_, payload) => {
    const { exception } = await markAsRead(await connect(owner), payload);

    expect(exception).toMatchObject({ code: 'BAD_REQUEST', statusCode: 400 });
  });

  it('never serves a count read just before a change from the cache afterwards', async () => {
    const notification = await createNotification(
      ctx,
      {},
      { toUser: [owner.id] },
    );
    await request(ctx.app.getHttpServer())
      .patch('/api/v1/notifications/mark-all')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const fresh = await createNotification(ctx, {}, { toUser: [owner.id] });
    expect(fresh.id).not.toBe(notification.id);
    // The read finds one unread notification; it is marked before that answer is cached.
    const repository = ctx.app.get(NotificationsRepository);
    const countUnread = repository.countUnread.bind(repository);
    vi.spyOn(repository, 'countUnread').mockImplementationOnce(
      async (recipient) => {
        const count = await countUnread(recipient);
        await request(ctx.app.getHttpServer())
          .patch(`/api/v1/notifications/mark/${fresh.id}`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .expect(200);
        return count;
      },
    );
    expect((await unread()).count).toBe(1);

    expect((await unread()).count).toBe(0);
  });
});
