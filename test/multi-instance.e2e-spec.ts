import request from 'supertest';
import { io, Socket } from 'socket.io-client';
import {
  createCompany,
  createE2eApp,
  createUser,
  E2eContext,
  tokensFor,
  waitFor,
} from './e2e-app.js';
import { User } from '../src/modules/identity/entities/user.entity.js';
import { LoggerService } from '../src/common/utils/logger.util.js';
import { SocketGateway } from '../src/shared/socket/socket.gateway.js';

const UNREACHABLE_REDIS = 'redis://127.0.0.1:1';

describe('Several instances (e2e)', () => {
  let first: E2eContext;
  let second: E2eContext;
  let user: User;
  const sockets: Socket[] = [];

  const connect = async (ctx: E2eContext) => {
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
    const received: unknown[] = [];
    socket.on('test-event', (payload: unknown) => received.push(payload));
    return { socket, received };
  };

  beforeAll(async () => {
    first = await createE2eApp();
    second = await createE2eApp();
    const company = await createCompany(first, 'multi');
    user = await createUser(first, 'multi-user', 'user', company.id);
  });

  afterEach(() => {
    sockets.splice(0).forEach((socket) => socket.disconnect());
  });

  afterAll(async () => {
    await first?.app.close();
    await second?.app.close();
  });

  it('delivers an emit from one instance to a socket on another', async () => {
    const { received } = await connect(second);

    // Repeated until the second instance has subscribed in Redis.
    await waitFor(async () => {
      first.app.get(SocketGateway).emitToUser(user.id, 'test-event', 'hi');
      await new Promise((resolve) => setTimeout(resolve, 100));
      return received.length > 0 ? received : undefined;
    });
    expect(received[0]).toBe('hi');
  });

  it('shuts down without warning about the subscriptions it drops', async () => {
    const warn = vi.spyOn(LoggerService.prototype, 'warn');
    const third = await createE2eApp();

    await third.app.close();

    expect(warn).not.toHaveBeenCalledWith(
      'Socket Redis command failed',
      expect.anything(),
    );
    warn.mockRestore();
  });

  it("disconnects a user's sockets on every instance", async () => {
    const onSecond = await connect(second);
    const onFirst = await connect(first);

    await waitFor(async () => {
      first.app.get(SocketGateway).disconnectUser(user.id);
      await new Promise((resolve) => setTimeout(resolve, 100));
      return onSecond.socket.disconnected ? true : undefined;
    });
    expect(onFirst.socket.disconnected).toBe(true);
  });

  it('shares rate limits between instances', async () => {
    const logIn = (ctx: E2eContext) =>
      request(ctx.app.getHttpServer())
        .post('/api/v1/auth/log-in')
        .send({ email: 'nobody@multi.test', password: 'Wrong-passw0rd' });

    for (let i = 0; i < 10; i++) {
      await logIn(i % 2 === 0 ? first : second).expect(401);
    }
    await logIn(first).expect(429);
    await logIn(second).expect(429);
  });

  describe('while Redis is unreachable', () => {
    let isolated: E2eContext;

    beforeAll(async () => {
      isolated = await createE2eApp({ REDIS_URL: UNREACHABLE_REDIS });
    });

    afterAll(async () => {
      await isolated?.app.close();
    });

    it('still serves and disconnects its own sockets', async () => {
      const { socket, received } = await connect(isolated);
      const gateway = isolated.app.get(SocketGateway);

      gateway.emitToUser(user.id, 'test-event', 'local');
      await waitFor(() =>
        Promise.resolve(received.length > 0 ? received : undefined),
      );
      expect(received[0]).toBe('local');

      gateway.disconnectUser(user.id);
      await waitFor(() =>
        Promise.resolve(socket.disconnected ? true : undefined),
      );
    });

    it('still rate-limits, counting in memory', async () => {
      const logIn = () =>
        request(isolated.app.getHttpServer())
          .post('/api/v1/auth/log-in')
          .send({ email: 'nobody@multi.test', password: 'Wrong-passw0rd' });

      for (let i = 0; i < 10; i++) {
        await logIn().expect(401);
      }
      await logIn().expect(429);
    });
  });
});
