import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { BaseWsExceptionFilter } from '@nestjs/websockets';
import {
  AcceptLanguageLocaleResolver,
  I18nService,
  type I18nKey,
} from '@nestjs/i18n';
import { throttlerMessage } from '@nestjs/throttler';
import { ApiError } from '../exceptions/api-error.exception.js';
import { LoggerService } from '../../common/utils/logger.util.js';
import { requestPath } from '../../common/utils/request-path.util.js';
import { SESSION_ERRORS } from '../../modules/identity/auth/session-validation.js';

// Messages that come from Nest, its packages or shared code rather than a t() call, by their English text.
const KNOWN_MESSAGES: Record<string, I18nKey> = {
  [SESSION_ERRORS.DEACTIVATED]: 'errors.session.deactivated',
  [SESSION_ERRORS.COMPANY_SUSPENDED]: 'errors.session.companySuspended',
  [SESSION_ERRORS.PASSWORD_CHANGED]: 'errors.session.passwordChanged',
  [SESSION_ERRORS.USER_NOT_FOUND]: 'errors.session.userNotFound',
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
};
const ROUTE_NOT_FOUND = /^Cannot ([A-Z]+) (\S+)$/;

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new LoggerService(HttpExceptionFilter.name);
  private readonly wsExceptionFilter = new BaseWsExceptionFilter();
  private readonly acceptLanguage = new AcceptLanguageLocaleResolver();

  constructor(
    private readonly configService: ConfigService,
    private readonly i18n: I18nService,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() === 'ws') {
      this.wsExceptionFilter.catch(exception, host);
      return;
    }

    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    let statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Internal server error';
    let errorStack: string | undefined;

    if (exception instanceof ApiError) {
      statusCode = exception.statusCode;
      message = exception.message;
    } else if (exception instanceof HttpException) {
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
    } else if (exception instanceof Error) {
      message = exception.message;
      errorStack = exception.stack;
    }

    const isDevelopment =
      this.configService.get<string>('NODE_ENV') === 'development';

    const logMessage = `${request.method} ${requestPath(request.url)} ${statusCode} - ${message}`;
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
    return message;
  }

  // Resolved here too: a request that matched no route never got a locale context.
  private localeOf(request: Request): string {
    const candidates =
      this.acceptLanguage.resolve({ headers: request.headers, query: {} }) ??
      [];
    for (const candidate of candidates) {
      const locale = this.i18n.matchLocale(candidate);
      if (locale) {
        return locale;
      }
    }
    return this.i18n.defaultLocale;
  }
}
