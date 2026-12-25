import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  ConnectedSocket,
} from '@nestjs/websockets';
import { Server } from 'socket.io';
import { ConfigService } from '@nestjs/config';
import { Injectable, UseFilters } from '@nestjs/common';
import { WsAuthenticator } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { SocketRateLimiter } from './socket.rate-limiter.js';
import { SocketExceptionFilter } from './socket-exception.filter.js';
import { getUserRoom, getRoleRoom } from './helpers/socket.room-helper.js';
import { I18nService } from '@nestjs/i18n';
import {
  emitSocketError,
  handshakeError,
} from './helpers/socket.error-handler.js';
import {
  SOCKET_EVENTS,
  type SocketErrorCode,
} from './constants/socket.constants.js';
import { isGlobalRole } from '../../common/constants/index.js';
import type { AuthenticatedSocket } from './interfaces/socket.interface.js';
import { User } from '../../modules/identity/entities/user.entity.js';
import { LoggerService } from '../../common/utils/logger.util.js';

@Injectable()
@WebSocketGateway()
@UseFilters(SocketExceptionFilter)
@Can.Anyone()
export class SocketGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server!: Server;

  private rateLimiter: SocketRateLimiter;
  private readonly logger = new LoggerService(SocketGateway.name);

  constructor(
    private configService: ConfigService,
    private wsAuthenticator: WsAuthenticator,
    private i18n: I18nService,
  ) {
    this.rateLimiter = new SocketRateLimiter(this.configService);
  }

  afterInit(): void {
    this.logger.info('Socket Gateway initialized');
    this.server.use((socket: AuthenticatedSocket, next) => {
      this.handleAuth(socket)
        .then((refusal) =>
          next(refusal && handshakeError(this.i18n, socket, refusal)),
        )
        .catch((err: unknown) => {
          this.logger.error('Socket authentication error', {
            stack: (err as Error).stack,
          });
          next(handshakeError(this.i18n, socket, 'INTERNAL_ERROR'));
        });
    });
  }

  private async handleAuth(
    socket: AuthenticatedSocket,
  ): Promise<SocketErrorCode | undefined> {
    const handshake = socket.handshake as {
      auth?: { token?: unknown };
      headers?: { authorization?: unknown };
    };
    if (!handshake.auth?.token && !handshake.headers?.authorization) {
      return 'AUTH_REQUIRED';
    }

    const result = await this.wsAuthenticator.authenticateConnection(
      socket,
      undefined,
      { required: false },
    );
    const user: unknown = result?.user;
    if (!(user instanceof User)) {
      return 'AUTH_FAILED';
    }
    if (!isGlobalRole(user.role) && !user.companyId) {
      return 'AUTH_FAILED';
    }

    socket.user = user;
    return undefined;
  }

  async handleConnection(client: AuthenticatedSocket): Promise<void> {
    const user = client.user;
    if (!user) {
      this.logger.warn(
        `Connection rejected: No user data, Socket: ${client.id}`,
      );
      client.disconnect();
      return;
    }

    this.logger.info(
      `Client connected: ${client.id}, User: ${user.id}, Company: ${user.companyId || 'none'}, Role: ${user.role}`,
    );

    const isGlobal = isGlobalRole(user.role);
    if (!isGlobal && !user.companyId) {
      this.logger.warn(
        `Connection rejected: No companyId for non-global user, User: ${user.id}, Role: ${user.role}`,
      );
      emitSocketError(this.i18n, client, 'AUTH_FAILED');
      client.disconnect();
      return;
    }

    // Every client event shares one budget per socket; over it, the event is dropped.
    client.use((_packet, next) => {
      if (this.rateLimiter.canSendRequest(user.id, client.id)) {
        next();
        return;
      }
      emitSocketError(this.i18n, client, 'RATE_LIMIT_EXCEEDED');
    });

    const userRoom = getUserRoom(user.id);
    await client.join(userRoom);
    this.logger.debug(`User ${user.id} joined room: ${userRoom}`);

    if (user.role && user.companyId) {
      const roleRoom = getRoleRoom(user.role, user.companyId);
      await client.join(roleRoom);
      this.logger.debug(`User ${user.id} joined role room: ${roleRoom}`);
    }

    // A password change, deactivation, suspension or role change committed after the handshake
    // was checked found no socket in these rooms to disconnect: check again now that it has joined.
    if (!(await this.stillAllowed(client, user))) {
      this.logger.warn(
        'Connection closed: the session changed during the handshake',
        {
          userId: user.id,
        },
      );
      client.disconnect(true);
      return;
    }

    this.logger.info(
      `Client connected successfully: ${client.id}, User: ${user.id}`,
    );
  }

  private async stillAllowed(
    client: AuthenticatedSocket,
    joined: User,
  ): Promise<boolean> {
    try {
      const result = await this.wsAuthenticator.authenticateConnection(
        client,
        undefined,
        { required: false },
      );
      const current: unknown = result?.user;
      return (
        current instanceof User &&
        current.role === joined.role &&
        current.companyId === joined.companyId
      );
    } catch (err: unknown) {
      this.logger.warn('Socket session check failed', {
        userId: joined.id,
        error: (err as Error).message,
      });
      return false;
    }
  }

  handleDisconnect(client: AuthenticatedSocket): void {
    const user = client.user;
    if (user) {
      this.logger.info(
        `Client disconnected: ${client.id}, User: ${user.id}, Company: ${user.companyId}, Role: ${user.role}`,
      );
      this.rateLimiter.clearSocket(user.id, client.id);
    } else {
      this.logger.info(`Client disconnected (unauthenticated): ${client.id}`);
    }
  }

  @SubscribeMessage(SOCKET_EVENTS.PING)
  handlePing(): {
    event: string;
    data: { message: string; timestamp: number };
  } {
    return {
      event: SOCKET_EVENTS.PONG,
      data: {
        message: 'pong',
        timestamp: Date.now(),
      },
    };
  }

  @SubscribeMessage(SOCKET_EVENTS.NOTIFICATION_READ)
  handleNotificationRead(@ConnectedSocket() client: AuthenticatedSocket): void {
    const user = client.user;
    if (!user) {
      emitSocketError(this.i18n, client, 'AUTH_FAILED');
    }
  }

  emitToUser(userId: string, event: string, payload: unknown): void {
    const room = getUserRoom(userId);
    this.server.to(room).emit(event, payload);
  }

  disconnectUser(userId: string): void {
    const room = getUserRoom(userId);
    // Local sockets directly: other instances are reached through Redis, which may be down.
    this.server?.local.in(room).disconnectSockets(true);
    this.server?.in(room).disconnectSockets(true);
  }

  emitToUsers(userIds: string[], event: string, payload: unknown): void {
    userIds.forEach((userId) => {
      const room = getUserRoom(userId);
      this.server.to(room).emit(event, payload);
    });
  }

  emitToRole(
    role: string,
    companyId: string,
    event: string,
    payload: unknown,
  ): void {
    const room = getRoleRoom(role, companyId);
    this.server.to(room).emit(event, payload);
  }

  emitToRoles(
    roles: string[],
    companyId: string,
    event: string,
    payload: unknown,
  ): void {
    roles.forEach((role) => {
      const room = getRoleRoom(role, companyId);
      this.server.to(room).emit(event, payload);
    });
  }

  emitToAll(event: string, payload: unknown): void {
    this.server.emit(event, payload);
  }

  getRateLimiterStats(): { totalTrackedSockets: number } {
    return this.rateLimiter.getStats();
  }

  clearUserRateLimit(userId: string): void {
    this.rateLimiter.clearUser(userId);
  }

  destroy(): void {
    this.rateLimiter.destroy();
  }
}
