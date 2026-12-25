import { io, Socket } from 'socket.io-client';
import { SOCKET_EVENTS } from '../src/shared/socket/constants/socket.constants.js';
import type { SocketErrorPayload } from '../src/shared/socket/interfaces/socket.interface.js';
import {
  createCompany,
  createE2eApp,
  createUser,
  E2eContext,
  tokensFor,
} from './e2e-app.js';

const LIMIT = 3;

describe('Socket rate limit (e2e)', () => {
  let ctx: E2eContext;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    ctx = await createE2eApp({ SOCKET_RATE_LIMIT_MAX_COUNT: String(LIMIT) });
  });

  afterAll(async () => {
    sockets.forEach((socket) => socket.close());
    await ctx?.app.close();
  });

  const connect = async (name: string) => {
    const company = await createCompany(ctx, `socket-limit-${name}`);
    const user = await createUser(ctx, name, 'user', company.id);
    const socket = io(ctx.url.replace('[::1]', '127.0.0.1'), {
      auth: { token: (await tokensFor(ctx, user)).accessToken, locale: 'ar' },
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
    });
    sockets.push(socket);
    await new Promise<void>((resolve, reject) => {
      socket.on('connect', () => resolve());
      socket.on('connect_error', reject);
    });
    const errors: SocketErrorPayload[] = [];
    socket.on(SOCKET_EVENTS.SOCKET_ERROR, (error: SocketErrorPayload) =>
      errors.push(error),
    );
    return { socket, errors };
  };

  const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

  it('counts ping, answering only up to the limit', async () => {
    const { socket, errors } = await connect('pinger');
    let pongs = 0;
    socket.on(SOCKET_EVENTS.PONG, () => pongs++);

    for (let i = 0; i < LIMIT + 2; i++) {
      socket.emit(SOCKET_EVENTS.PING);
    }
    await settle();

    expect(pongs).toBe(LIMIT);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toMatchObject({
      code: 'RATE_LIMIT_EXCEEDED',
      statusCode: 429,
      message: 'عدد الطلبات كبير جدًا، يرجى التمهل',
    });
  });

  it('shares one budget across every client event, unknown ones included', async () => {
    const { socket, errors } = await connect('mixed');
    let pongs = 0;
    socket.on(SOCKET_EVENTS.PONG, () => pongs++);

    socket.emit(SOCKET_EVENTS.NOTIFICATION_READ);
    socket.emit('noSuchEvent');
    socket.emit(SOCKET_EVENTS.PING);
    socket.emit(SOCKET_EVENTS.PING);
    await settle();

    expect(pongs).toBe(1);
    expect(errors.map((error) => error.code)).toEqual(['RATE_LIMIT_EXCEEDED']);
  });
});
