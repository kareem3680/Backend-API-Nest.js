import { randomBytes } from 'crypto';
import { get } from 'http';
import request from 'supertest';
import { io } from 'socket.io-client';
import {
  createCompany,
  createE2eApp,
  createUser,
  E2eContext,
  tokensFor,
} from './e2e-app.js';

// HTTP CORS and the Socket.io handshake share one origin list, with credentials.
describe('Allowed origins (e2e)', () => {
  const preflight = (ctx: E2eContext, origin: string) =>
    request(ctx.app.getHttpServer())
      .options('/api/v1')
      .set('Origin', origin)
      .set('Access-Control-Request-Method', 'GET');
  const socketHandshake = (ctx: E2eContext, origin: string) =>
    request(ctx.app.getHttpServer())
      .get('/socket.io/?EIO=4&transport=polling')
      .set('Origin', origin);

  describe('with ALLOWED_ORIGINS set', () => {
    let ctx: E2eContext;

    beforeAll(async () => {
      ctx = await createE2eApp({
        ALLOWED_ORIGINS: 'https://app.example.test, https://admin.example.test',
      });
    });

    afterAll(async () => {
      await ctx?.app.close();
    });

    it.each(['https://app.example.test', 'https://admin.example.test'])(
      'allows %s over HTTP and Socket.io, with credentials',
      async (origin) => {
        const http = await preflight(ctx, origin);
        expect(http.headers['access-control-allow-origin']).toBe(origin);
        expect(http.headers['access-control-allow-credentials']).toBe('true');

        const socket = await socketHandshake(ctx, origin).expect(200);
        expect(socket.headers['access-control-allow-origin']).toBe(origin);
        expect(socket.headers['access-control-allow-credentials']).toBe('true');
      },
    );

    it('allows no other origin', async () => {
      const http = await preflight(ctx, 'https://evil.example.test');
      expect(http.headers['access-control-allow-origin']).toBeUndefined();

      const socket = await socketHandshake(ctx, 'https://evil.example.test');
      expect(socket.headers['access-control-allow-origin']).toBeUndefined();
      expect(socket.status).toBe(403);
      expect(socket.body).toEqual({ code: 4, message: 'Origin not allowed' });
    });

    it('refuses the WebSocket upgrade of another origin', async () => {
      const answer = await new Promise<{ status?: number; text: string }>(
        (resolve, reject) => {
          get(`${ctx.url}/socket.io/?EIO=4&transport=websocket`, {
            headers: {
              Origin: 'https://evil.example.test',
              Connection: 'Upgrade',
              Upgrade: 'websocket',
              'Sec-WebSocket-Version': '13',
              'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
            },
          })
            .on('response', (res) => {
              let text = '';
              res.on('data', (chunk: Buffer) => (text += chunk.toString()));
              res.on('end', () => resolve({ status: res.statusCode, text }));
            })
            .on('upgrade', () => reject(new Error('upgraded')))
            .on('error', reject);
        },
      );
      expect(answer).toEqual({ status: 400, text: 'Origin not allowed' });
    });

    // The Socket.io client sends the headers a browser, or a native app, would.
    describe.each(['polling', 'websocket'] as const)('over %s', (transport) => {
      let token: string;
      const connect = (extraHeaders: Record<string, string>, auth: object) => {
        const socket = io(ctx.url, {
          auth,
          extraHeaders,
          transports: [transport],
          reconnection: false,
          forceNew: true,
        });
        return new Promise<string>((resolve) => {
          socket.on('connect', () => resolve('connected'));
          socket.on('connect_error', (error) => resolve(error.message));
        }).finally(() => socket.close());
      };

      beforeAll(async () => {
        const company = await createCompany(ctx, `origin-${transport}`);
        const user = await createUser(
          ctx,
          `origin-${transport}`,
          'user',
          company.id,
        );
        token = (await tokensFor(ctx, user)).accessToken;
      });

      it('connects a client that sends no Origin, only with a valid token', async () => {
        expect(await connect({}, { token })).toBe('connected');
        expect(await connect({}, {})).toBe('Authentication required');
        expect(await connect({}, { token: 'x' })).toBe('Authentication failed');
      });

      it('connects an allowed Origin', async () => {
        expect(
          await connect({ Origin: 'https://app.example.test' }, { token }),
        ).toBe('connected');
      });

      it.each([
        'https://evil.example.test',
        'null',
        'http://app.example.test',
        'https://app.example.test.evil.test',
      ])('refuses the Origin %s, even with a valid token', async (Origin) => {
        expect(await connect({ Origin }, { token })).toBe(
          `${transport === 'polling' ? 'xhr poll' : 'websocket'} error`,
        );
      });
    });
  });

  describe('with ALLOWED_ORIGINS unset under NODE_ENV=test', () => {
    let ctx: E2eContext;

    beforeAll(async () => {
      ctx = await createE2eApp({ ALLOWED_ORIGINS: '' });
    });

    afterAll(async () => {
      await ctx?.app.close();
    });

    it.each([
      'http://localhost:3000',
      'http://localhost:4200',
      'http://localhost:5173',
    ])('allows the local origin %s', async (origin) => {
      const http = await preflight(ctx, origin);
      expect(http.headers['access-control-allow-origin']).toBe(origin);

      const socket = await socketHandshake(ctx, origin).expect(200);
      expect(socket.headers['access-control-allow-origin']).toBe(origin);
    });

    it('allows no other origin', async () => {
      const http = await preflight(ctx, 'https://app.example.test');
      expect(http.headers['access-control-allow-origin']).toBeUndefined();
    });
  });
});
