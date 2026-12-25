import request from 'supertest';
import { createE2eApp, E2eContext } from './e2e-app.js';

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
