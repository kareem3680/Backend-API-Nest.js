import { INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { createClient } from '@redis/client';
import type { Server, ServerOptions } from 'socket.io';
import { LoggerService } from '../../common/utils/logger.util.js';

const MAX_RECONNECT_DELAY_MS = 5000;

type RedisClient = ReturnType<typeof createClient>;

/**
 * Socket.io across instances: emits and disconnects reach sockets on every instance through
 * Redis pub/sub. While Redis is down, each instance still serves its own sockets.
 */
export class SocketIoAdapter extends IoAdapter {
  private readonly redisLogger = new LoggerService('SocketIoAdapter');
  private readonly pubClient: RedisClient;
  private readonly subClient: RedisClient;
  private closing = false;

  constructor(
    app: INestApplicationContext,
    private readonly allowedOrigins: string[],
    redis: { url: string; connectTimeout: number },
  ) {
    super(app);
    const options = {
      url: redis.url,
      socket: {
        connectTimeout: Number(redis.connectTimeout),
        reconnectStrategy: (retries: number) =>
          Math.min(retries * 200, MAX_RECONNECT_DELAY_MS),
      },
    };
    // Publishing fails at once while Redis is down; subscriptions wait for it.
    this.pubClient = createClient({ ...options, disableOfflineQueue: true });
    this.subClient = createClient(options);
    for (const client of [this.pubClient, this.subClient]) {
      client.on('error', (error: Error) =>
        this.redisLogger.warn('Socket Redis unavailable', {
          error: error.message,
        }),
      );
      // Not awaited: the app starts, and serves local sockets, while Redis is unreachable.
      client.connect().catch(() => undefined);
    }
  }

  createIOServer(port: number | undefined, options?: ServerOptions): Server {
    const server = super.createIOServer(port, {
      ...options,
      cors: {
        origin: this.allowedOrigins,
        methods: ['GET', 'POST'],
        credentials: true,
      },
      // CORS alone does not stop a WebSocket. Clients other than browsers send no Origin.
      allowRequest: ({ headers: { origin } }, callback) => {
        const allowed =
          origin === undefined || this.allowedOrigins.includes(origin);
        callback(allowed ? null : 'Origin not allowed', allowed);
      },
    } as ServerOptions) as Server;
    server.adapter(
      createAdapter(this.settled(this.pubClient), this.settled(this.subClient)),
    );
    return server;
  }

  async dispose(): Promise<void> {
    await super.dispose();
    // Unsubscribing still in progress ends with the connection it no longer needs.
    this.closing = true;
    this.pubClient.destroy();
    this.subClient.destroy();
  }

  // The adapter does not handle its publish and subscribe promises; a rejection there would
  // be unhandled, which ends the process. Local delivery does not depend on them.
  private settled(client: RedisClient): RedisClient {
    return new Proxy(client, {
      get: (target, property, receiver) => {
        const value: unknown = Reflect.get(target, property, receiver);
        if (typeof value !== 'function') {
          return value;
        }
        return (...args: unknown[]) => {
          const result: unknown = (value as (...a: unknown[]) => unknown).apply(
            target,
            args,
          );
          if (result instanceof Promise) {
            return result.catch((error: Error) => {
              if (this.closing) {
                return;
              }
              this.redisLogger.warn('Socket Redis command failed', {
                command: String(property),
                error: error.message,
              });
            });
          }
          return result;
        };
      },
    });
  }
}
