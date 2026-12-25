import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { setTimeout as sleep } from 'node:timers/promises';
import { from, lastValueFrom, Observable } from 'rxjs';
import { LoggerService } from '../../../common/utils/logger.util.js';

export const RESET_MIN_DURATION_MS = 500;

/**
 * Answers the public reset routes after at least `RESET_MIN_DURATION_MS`, whatever happened:
 * validation errors, unknown or blocked accounts, wrong codes or tokens, failures and success
 * all take the same time, so the timing does not tell whether an address is registered.
 */
@Injectable()
export class MinimumDurationInterceptor implements NestInterceptor {
  private readonly logger = new LoggerService('password');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const started = Date.now();
    return from(
      this.settle(
        started,
        context.getHandler().name,
        lastValueFrom(next.handle(), { defaultValue: undefined }),
      ),
    );
  }

  private async settle<T>(
    started: number,
    operation: string,
    work: Promise<T>,
  ): Promise<T> {
    try {
      return await work;
    } finally {
      const elapsedMs = Date.now() - started;
      if (elapsedMs > RESET_MIN_DURATION_MS) {
        this.logger.warn('Password reset route exceeded its minimum duration', {
          operation,
          elapsedMs,
        });
      } else {
        await sleep(RESET_MIN_DURATION_MS - elapsedMs);
      }
    }
  }
}
