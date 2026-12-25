import { Socket } from 'socket.io';
import type { I18nKey, I18nService } from '@nestjs/i18n';
import {
  SOCKET_ERRORS,
  SOCKET_EVENTS,
  type SocketErrorCode,
} from '../constants/socket.constants.js';
import { SocketErrorPayload } from '../interfaces/socket.interface.js';
import { socketLocale } from '../../../i18n/locale-resolution.js';

// Only fixed codes are accepted, so nothing internal can reach the client.
export function socketErrorPayload(
  i18n: I18nService,
  socket: Socket,
  code: SocketErrorCode,
  key: I18nKey = SOCKET_ERRORS[code].key,
): SocketErrorPayload {
  const { statusCode } = SOCKET_ERRORS[code];
  return {
    code,
    message: i18n.translate(key, {
      locale: socketLocale(i18n, socket.handshake),
    }),
    statusCode,
    timestamp: new Date().toISOString(),
  };
}

export function emitSocketError(
  i18n: I18nService,
  socket: Socket,
  code: SocketErrorCode,
): void {
  socket.emit(
    SOCKET_EVENTS.SOCKET_ERROR,
    socketErrorPayload(i18n, socket, code),
  );
}

/** The error a handshake middleware passes to `next()`: the client gets it as `connect_error`. */
export function handshakeError(
  i18n: I18nService,
  socket: Socket,
  code: SocketErrorCode,
): Error & { data: { code: SocketErrorCode; statusCode: number } } {
  const { message, statusCode } = socketErrorPayload(i18n, socket, code);
  return Object.assign(new Error(message), { data: { code, statusCode } });
}
