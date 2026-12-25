import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { I18nService, type I18nKey } from '@nestjs/i18n';
import { throttlerMessage } from '@nestjs/throttler';
import { QueryFailedError } from 'typeorm';
import { TooManyAttemptsException } from '../exceptions/too-many-attempts.exception.js';
import { LoggerService } from '../../common/utils/logger.util.js';
import { requestPath } from '../../common/utils/request-path.util.js';
import { requestLocale } from '../../i18n/locale-resolution.js';
import { SESSION_ERROR_KEYS } from '../../modules/identity/auth/session-validation.js';

// Messages that come from Nest, its packages or shared code rather than a t() call, by their English text.
const KNOWN_MESSAGES: Record<string, I18nKey> = {
  ...SESSION_ERROR_KEYS,
  'Bad Request': 'errors.http.badRequest',
  Unauthorized: 'errors.http.unauthorized',
  Forbidden: 'errors.http.forbidden',
  'Forbidden resource': 'errors.http.forbiddenResource',
  'Not Found': 'errors.http.notFound',
  [throttlerMessage]: 'errors.http.tooManyRequests',
  'Internal server error': 'errors.http.internal',
  'Validation failed (uuid is expected)': 'errors.http.invalidUuid',
  'token expired': 'errors.http.tokenExpired',
  'malformed token': 'errors.http.tokenMalformed',
  'invalid signature': 'errors.http.tokenInvalidSignature',
  'unsupported algorithm': 'errors.http.tokenUnsupportedAlgorithm',
  'unsupported critical header': 'errors.http.tokenUnsupportedHeader',
  'token not yet valid': 'errors.http.tokenNotYetValid',
  'token issued in the future': 'errors.http.tokenIssuedInFuture',
  'Refresh token invalid': 'errors.http.refreshTokenInvalid',
  'Refresh token expired': 'errors.http.refreshTokenExpired',
  'Refresh token reused': 'errors.http.refreshTokenReused',
  'request entity too large': 'errors.http.bodyTooLarge',
  'too many parameters': 'errors.http.tooManyParameters',
};
const MESSAGES_WITH_VALUE: [RegExp, I18nKey][] = [
  [/^unsupported charset "(.*)"$/s, 'errors.http.unsupportedCharset'],
  [/^unsupported content encoding "(.*)"$/s, 'errors.http.unsupportedEncoding'],
  [/^Failed to decode param '(.*)'$/s, 'errors.http.undecodableParam'],
];
// PostgreSQL cannot store a NUL character, which JSON strings and query values may carry.
const INVALID_BYTE_SEQUENCE = '22021';
const hasUnstorableText = (exception: unknown): boolean =>
  exception instanceof QueryFailedError &&
  (exception.driverError as { code?: string }).code === INVALID_BYTE_SEQUENCE;
// The body could not be read. The parser's message may quote it, and so a password, in wording
// that differs between versions, so it is never used. Nest keeps the parser's error as the cause.
const isUnreadableBody = (exception: unknown): boolean =>
  exception instanceof HttpException &&
  exception.getStatus() === (HttpStatus.BAD_REQUEST as number) &&
  !(exception.cause instanceof URIError) &&
  (exception.cause as { status?: unknown } | undefined)?.status ===
    HttpStatus.BAD_REQUEST;
const EMAIL = /[^\s"@]{1,64}@[^\s"@]+/g;
const ROUTE_NOT_FOUND = /^Cannot ([A-Z]+) (\S+)$/;

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new LoggerService(HttpExceptionFilter.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly i18n: I18nService,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    let statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Internal server error';
    let errorStack: string | undefined;

    if (exception instanceof HttpException) {
      statusCode = exception.getStatus();
      const exceptionResponse = exception.getResponse();

      if (typeof exceptionResponse === 'string') {
        message = exceptionResponse;
      } else if (
        exceptionResponse &&
        typeof exceptionResponse === 'object' &&
        'message' in exceptionResponse
      ) {
        const nestedMessage = (exceptionResponse as Record<string, unknown>)
          .message;
        message = Array.isArray(nestedMessage)
          ? nestedMessage.join(', ')
          : String(nestedMessage);
      } else {
        message = exception.message;
      }
    } else if (hasUnstorableText(exception)) {
      statusCode = HttpStatus.BAD_REQUEST;
      message = 'Bad Request';
    } else if (exception instanceof Error) {
      message = exception.message;
      errorStack = exception.stack;
    }

    if (isUnreadableBody(exception)) {
      message = 'Bad Request';
    }

    const isDevelopment =
      this.configService.get<string>('NODE_ENV') === 'development';

    const logMessage =
      `${request.method} ${requestPath(request.url)} ${statusCode} - ${message}`.replace(
        EMAIL,
        '[email]',
      );
    if (statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(logMessage, { stack: errorStack });
    } else {
      this.logger.warn(logMessage);
    }

    const responseBody: Record<string, unknown> = {
      status: statusCode >= HttpStatus.INTERNAL_SERVER_ERROR ? 'error' : 'fail',
      message: this.localize(
        request,
        statusCode >= HttpStatus.INTERNAL_SERVER_ERROR && !isDevelopment
          ? 'Internal server error'
          : message,
      ),
      path: request.url,
      timestamp: new Date().toISOString(),
    };

    if (isDevelopment && errorStack) {
      responseBody.stack = errorStack;
    }

    if (exception instanceof TooManyAttemptsException) {
      response.setHeader('Retry-After', exception.retryAfterSeconds);
    }
    response.status(statusCode).json(responseBody);
  }

  private localize(request: Request, message: string): string {
    const locale = this.localeOf(request);
    const key = KNOWN_MESSAGES[message];
    if (key) {
      return this.i18n.translate(key, { locale });
    }
    const route = ROUTE_NOT_FOUND.exec(message);
    if (route) {
      return this.i18n.translate('errors.http.routeNotFound', {
        locale,
        args: { method: route[1], path: route[2] },
      });
    }
    for (const [pattern, valueKey] of MESSAGES_WITH_VALUE) {
      const match = pattern.exec(message);
      if (match) {
        return this.i18n.translate(valueKey, {
          locale,
          args: { value: match[1] },
        });
      }
    }
    return message;
  }

  // Resolved here too: a request that matched no route never got a locale context.
  private localeOf(request: Request): string {
    return requestLocale(this.i18n, request.headers);
  }
}
