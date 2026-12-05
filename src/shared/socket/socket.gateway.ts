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
import { Injectable } from '@nestjs/common';
import { WsAuthenticator } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { SocketRateLimiter } from './socket.rate-limiter.js';
import { getUserRoom, getRoleRoom } from './helpers/socket.room-helper.js';
import { emitSocketError } from './helpers/socket.error-handler.js';
import {
  SOCKET_EVENTS,
  SOCKET_ERROR_MESSAGES,
} from './constants/socket.constants.js';
import { isGlobalRole } from '../../common/constants/index.js';
import type { AuthenticatedSocket } from './interfaces/socket.interface.js';
import { User } from '../../modules/identity/entities/user.entity.js';
import { LoggerService } from '../../common/utils/logger.util.js';

@Injectable()
@WebSocketGateway()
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
  ) {
    this.rateLimiter = new SocketRateLimiter(this.configService);
  }

  afterInit(): void {
    this.logger.info('Socket Gateway initialized');
    this.server.use((socket: AuthenticatedSocket, next) => {
      this.handleAuth(socket)
        .then(() => next())
        .catch((err: Error) => next(err));
    });
  }

  private async handleAuth(socket: AuthenticatedSocket): Promise<void> {
    const handshake = socket.handshake as {
      auth?: { token?: unknown };
      headers?: { authorization?: unknown };
    };
    if (!handshake.auth?.token && !handshake.headers?.authorization) {
      throw new Error(SOCKET_ERROR_MESSAGES.AUTH_REQUIRED);
    }

    const result = await this.wsAuthenticator.authenticateConnection(
      socket,
      undefined,
      { required: false },
    );
    const user: unknown = result?.user;
    if (!(user instanceof User)) {
      throw new Error(SOCKET_ERROR_MESSAGES.AUTH_FAILED);
    }
    if (!isGlobalRole(user.role) && !user.companyId) {
      throw new Error(SOCKET_ERROR_MESSAGES.AUTH_FAILED);
    }

    socket.user = user;
  }

  handleConnection(client: AuthenticatedSocket): void {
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
      emitSocketError(client, SOCKET_ERROR_MESSAGES.AUTH_FAILED, 401);
      client.disconnect();
      return;
    }

    const userRoom = getUserRoom(user.id);
    void client.join(userRoom);
    this.logger.debug(`User ${user.id} joined room: ${userRoom}`);

    if (user.role && user.companyId) {
      const roleRoom = getRoleRoom(user.role, user.companyId);
      void client.join(roleRoom);
      this.logger.debug(`User ${user.id} joined role room: ${roleRoom}`);
    }

    this.logger.info(
      `Client connected successfully: ${client.id}, User: ${user.id}`,
    );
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
      emitSocketError(client, SOCKET_ERROR_MESSAGES.AUTH_FAILED, 401);
      return;
    }

    if (!this.rateLimiter.canSendRequest(user.id, client.id)) {
      emitSocketError(client, SOCKET_ERROR_MESSAGES.RATE_LIMIT_EXCEEDED, 429);
      return;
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
