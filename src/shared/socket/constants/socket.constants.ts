import type { I18nKey } from '@nestjs/i18n';

export const SOCKET_ROOM_PREFIXES = {
  USER: 'user_',
  ROLE: 'role_',
  SESSION: 'session_',
} as const;

export const SOCKET_EVENTS = {
  NEW_NOTIFICATION: 'newNotification',
  NOTIFICATION_READ: 'notificationRead',
  NOTIFICATIONS_READ: 'notificationsRead',
  SOCKET_ERROR: 'socketError',
  EXCEPTION: 'exception',
  PING: 'ping',
  PONG: 'pong',
} as const;

// Codes are the same in every language; the message is translated for the socket.
export const SOCKET_ERRORS = {
  AUTH_REQUIRED: { statusCode: 401, key: 'errors.socket.authRequired' },
  AUTH_FAILED: { statusCode: 401, key: 'errors.socket.authFailed' },
  FORBIDDEN: { statusCode: 403, key: 'errors.socket.forbidden' },
  BAD_REQUEST: { statusCode: 400, key: 'errors.socket.badRequest' },
  NOT_FOUND: { statusCode: 404, key: 'errors.socket.notFound' },
  RATE_LIMIT_EXCEEDED: {
    statusCode: 429,
    key: 'errors.socket.rateLimitExceeded',
  },
  INTERNAL_ERROR: { statusCode: 500, key: 'errors.socket.internal' },
} as const satisfies Record<string, { statusCode: number; key: I18nKey }>;

export type SocketErrorCode = keyof typeof SOCKET_ERRORS;
