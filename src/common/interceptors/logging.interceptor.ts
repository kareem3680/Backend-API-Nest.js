import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { Response } from 'express';
import { Request as CustomRequest } from '../interfaces/request.interface.js';
import { LoggerService } from '../utils/logger.util.js';
import { requestPath } from '../utils/request-path.util.js';
import { HEALTH_PATHS } from '../constants/index.js';

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new LoggerService('HTTP');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const ctx = context.switchToHttp();
    const request = ctx.getRequest<CustomRequest>();
    const response = ctx.getResponse<Response>();
    const { method } = request;
    const path = requestPath(request.url);
    if (HEALTH_PATHS.includes(path)) {
      return next.handle();
    }
    const user = request.user;
    const startTime = Date.now();

    // Failures are logged once, by HttpExceptionFilter, which also sees those thrown by guards.
    return next.handle().pipe(
      tap(() => {
        const duration = Date.now() - startTime;
        const userId = user?.id || 'unauthenticated';
        this.logger.info(
          `${method} ${path} ${response.statusCode} ${duration}ms - ${userId}`,
        );
      }),
    );
  }
}
