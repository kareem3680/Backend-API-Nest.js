import {
  ArgumentsHost,
  Catch,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { BaseWsExceptionFilter, WsException } from '@nestjs/websockets';
import { I18nService, type I18nKey } from '@nestjs/i18n';
import type { Socket } from 'socket.io';
import { socketErrorPayload } from './helpers/socket.error-handler.js';
import {
  SOCKET_EVENTS,
  type SocketErrorCode,
} from './constants/socket.constants.js';
import { SESSION_ERROR_KEYS } from '../../modules/identity/auth/session-validation.js';
import { LoggerService } from '../../common/utils/logger.util.js';

/**
 * Errors of socket messages: a fixed code and its translated message, never the exception
 * text. Applied on the gateway, because Nest does not run global filters for gateways.
 */
@Catch()
@Injectable()
export class SocketExceptionFilter extends BaseWsExceptionFilter {
  private readonly logger = new LoggerService(SocketExceptionFilter.name);

  constructor(private readonly i18n: I18nService) {
    super();
  }

  override catch(exception: unknown, host: ArgumentsHost): void {
    const client = host.switchToWs().getClient<Socket>();
    const { code, key } = errorOf(exception);
    if (code === 'INTERNAL_ERROR') {
      this.logger.error('Socket message failed', {
        stack: exception instanceof Error ? exception.stack : undefined,
      });
    }
    client.emit(SOCKET_EVENTS.EXCEPTION, {
      status: 'error',
      ...socketErrorPayload(this.i18n, client, code, key),
    });
  }
}

// Refusals from @nestjs/authentication and @nestjs/authorization carry their status code, and so
// do the HTTP exceptions of services and pipes shared with the routes. A session reason
// (deactivated, suspended...) keeps its own text under AUTH_FAILED.
const errorOf = (
  exception: unknown,
): { code: SocketErrorCode; key?: I18nKey } => {
  const { statusCode, message } = detailsOf(exception);
  switch (statusCode) {
    case HttpStatus.UNAUTHORIZED:
      return {
        code: 'AUTH_FAILED',
        key:
          typeof message === 'string' ? SESSION_ERROR_KEYS[message] : undefined,
      };
    case HttpStatus.FORBIDDEN:
      return { code: 'FORBIDDEN' };
    case HttpStatus.BAD_REQUEST:
      return { code: 'BAD_REQUEST' };
    case HttpStatus.NOT_FOUND:
      return { code: 'NOT_FOUND' };
    case HttpStatus.TOO_MANY_REQUESTS:
      return { code: 'RATE_LIMIT_EXCEEDED' };
    default:
      return { code: 'INTERNAL_ERROR' };
  }
};

const detailsOf = (
  exception: unknown,
): { statusCode?: unknown; message?: unknown } => {
  if (exception instanceof HttpException) {
    return { statusCode: exception.getStatus(), message: exception.message };
  }
  const error = exception instanceof WsException ? exception.getError() : null;
  return error && typeof error === 'object' ? error : {};
};
