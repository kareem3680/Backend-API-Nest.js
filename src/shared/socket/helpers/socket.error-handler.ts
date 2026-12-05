import { Socket } from 'socket.io';
import {
  SOCKET_EVENTS,
  SocketErrorMessage,
} from '../constants/socket.constants.js';
import { SocketErrorPayload } from '../interfaces/socket.interface.js';

export function emitSocketError(
  socket: Socket,
  message: SocketErrorMessage,
  statusCode: number = 500,
): void {
  const payload: SocketErrorPayload = {
    message: sanitizeErrorMessage(message),
    statusCode,
    timestamp: new Date().toISOString(),
  };

  socket.emit(SOCKET_EVENTS.SOCKET_ERROR, payload);
}

function sanitizeErrorMessage(message: string): string {
  if (!message || typeof message !== 'string') {
    return 'An error occurred';
  }

  const cleaned = message
    .split('\n')[0]
    .replace(/at .+:\d+:\d+/g, '')
    .replace(/[/\w.-]+/g, '')
    .trim();

  return cleaned || 'An error occurred';
}
