import { createServer, Socket, AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { createE2eApp, E2eContext } from './e2e-app.js';
import { CacheService } from '../src/shared/cache/cache.service.js';

interface StallingProxy {
  url: string;
  stall: () => void;
  close: () => Promise<void>;
}

// Forwards to the e2e Redis until `stall()`; then it keeps the connections open but passes
// nothing on, as a network partition does.
function startStallingProxy(target: URL): Promise<StallingProxy> {
  let stalled = false;
  const sockets = new Set<Socket>();
  const server = createServer((client) => {
    const upstream = new Socket().connect(Number(target.port), target.hostname);
    sockets.add(client).add(upstream);
    client.on('data', (chunk) => !stalled && upstream.write(chunk));
    upstream.on('data', (chunk) => !stalled && client.write(chunk));
    const close = () => {
      client.destroy();
      upstream.destroy();
    };
    client.on('close', close).on('error', close);
    upstream.on('close', close).on('error', close);
  });

  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({
        url: `redis://127.0.0.1:${(server.address() as AddressInfo).port}`,
        stall: () => {
          stalled = true;
        },
        close: () => {
          sockets.forEach((socket) => socket.destroy());
          return new Promise((done) => server.close(() => done()));
        },
      }),
    ),
  );
}

interface LatencyProxy {
  url: string;
  close: () => Promise<void>;
}

// Forwards to the e2e Redis `delayMs` late each way, as a remote Redis answers: the
// connect, HELLO and AUTH round trips then take several times `delayMs`.
function startLatencyProxy(
  target: URL,
  delayMs: number,
): Promise<LatencyProxy> {
  const sockets = new Set<Socket>();
  const server = createServer((client) => {
    const upstream = new Socket().connect(Number(target.port), target.hostname);
    sockets.add(client).add(upstream);
    const forward = (to: Socket) => (chunk: Buffer) =>
      setTimeout(() => !to.destroyed && to.write(chunk), delayMs);
    client.on('data', forward(upstream));
    upstream.on('data', forward(client));
    const close = () => {
      client.destroy();
      upstream.destroy();
    };
    client.on('close', close).on('error', close);
    upstream.on('close', close).on('error', close);
  });

  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({
        url: `redis://127.0.0.1:${(server.address() as AddressInfo).port}`,
        close: () => {
          sockets.forEach((socket) => socket.destroy());
          return new Promise((done) => server.close(() => done()));
        },
      }),
    ),
  );
}

describe('Redis cache (e2e)', () => {
  describe('counters', () => {
    let ctx: E2eContext;

    beforeAll(async () => {
      ctx = await createE2eApp();
    });

    afterAll(async () => {
      await ctx?.app.close();
    });

    it('increments atomically under concurrency and starts the TTL once', async () => {
      const cache = ctx.app.get(CacheService);
      const key = `counter-${randomUUID()}`;

      const counts = await Promise.all(
        Array.from({ length: 20 }, () => cache.incrementOrFail(key, 60)),
      );

      expect(counts.sort((a, b) => a - b)).toEqual(
        Array.from({ length: 20 }, (_, i) => i + 1),
      );
      await cache.deleteCounter(key);
      await expect(cache.incrementOrFail(key, 60)).resolves.toBe(1);
    });
  });

  describe('a remote Redis with a slow handshake', () => {
    let ctx: E2eContext;
    let proxy: LatencyProxy;
    const redisUrl = process.env.REDIS_URL!;

    beforeAll(async () => {
      proxy = await startLatencyProxy(new URL(redisUrl), 150);
      process.env.REDIS_URL = proxy.url;
      ctx = await createE2eApp();
    });

    afterAll(async () => {
      process.env.REDIS_URL = redisUrl;
      await proxy?.close();
      await ctx?.app.close();
    });

    it('connects and serves counters from Redis', async () => {
      const cache = ctx.app.get(CacheService);
      const key = `counter-${randomUUID()}`;

      await expect(cache.incrementOrFail(key, 60)).resolves.toBe(1);
      await cache.deleteCounter(key);
    });
  });

  describe('a Redis that stops answering', () => {
    let ctx: E2eContext;
    let proxy: StallingProxy;
    const redisUrl = process.env.REDIS_URL!;

    beforeAll(async () => {
      proxy = await startStallingProxy(new URL(redisUrl));
      process.env.REDIS_URL = proxy.url;
      ctx = await createE2eApp();
    });

    afterAll(async () => {
      process.env.REDIS_URL = redisUrl;
      await proxy?.close();
      await ctx?.app.close();
    });

    it('times commands out, so reads fall back and counters fail closed', async () => {
      const cache = ctx.app.get(CacheService);
      await cache.set('partition-probe', 'ok', 60);
      await expect(cache.get('partition-probe')).resolves.toBe('ok');

      proxy.stall();

      const started = Date.now();
      await expect(cache.get('partition-probe')).resolves.toBeNull();
      expect(Date.now() - started).toBeLessThan(1500);
      await expect(
        cache.incrementOrFail(`counter-${randomUUID()}`, 60),
      ).rejects.toThrow();
    });
  });
});
