import {
  BadRequestException,
  CallHandler,
  ExecutionContext,
} from '@nestjs/common';
import { lastValueFrom, Observable, throwError, timer, map, of } from 'rxjs';
import { LoggerService } from '../../../common/utils/logger.util.js';
import {
  MinimumDurationInterceptor,
  RESET_MIN_DURATION_MS,
} from './minimum-duration.interceptor.js';

describe('MinimumDurationInterceptor', () => {
  const interceptor = new MinimumDurationInterceptor();
  const context = {
    getHandler: () => function verifyResetCode() {},
  } as unknown as ExecutionContext;
  const handler = (result: Observable<unknown>): CallHandler => ({
    handle: () => result,
  });

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  // Runs the interceptor and reports whether it settled before the minimum, and how long it took.
  const timed = async (result: Observable<unknown>) => {
    const started = Date.now();
    let settled = false;
    const outcome = lastValueFrom(
      interceptor.intercept(context, handler(result)),
    ).then(
      (value) => {
        settled = true;
        return value;
      },
      (error: unknown) => {
        settled = true;
        throw error;
      },
    );
    await vi.advanceTimersByTimeAsync(RESET_MIN_DURATION_MS - 1);
    const earlyAt = settled;
    await vi.advanceTimersByTimeAsync(1);
    return { outcome, earlyAt, elapsed: Date.now() - started };
  };

  it('is 500 ms', () => {
    expect(RESET_MIN_DURATION_MS).toBe(500);
  });

  it('answers a fast success after exactly 500 ms, with its value', async () => {
    const { outcome, earlyAt, elapsed } = await timed(
      of({ status: 'success' }),
    );

    expect(earlyAt).toBe(false);
    await expect(outcome).resolves.toEqual({ status: 'success' });
    expect(elapsed).toBe(500);
  });

  it.each([
    ['a validation or wrong-code error', () => new BadRequestException('bad')],
    ['an unexpected failure', () => new Error('database down')],
  ])('rethrows %s only after exactly 500 ms', async (_, error) => {
    const thrown = error();
    const { outcome, earlyAt, elapsed } = await timed(throwError(() => thrown));

    expect(earlyAt).toBe(false);
    await expect(outcome).rejects.toBe(thrown);
    expect(elapsed).toBe(500);
  });

  it('waits only for the rest of the 500 ms after slower work', async () => {
    const { outcome, earlyAt, elapsed } = await timed(
      timer(300).pipe(map(() => 'done')),
    );

    expect(earlyAt).toBe(false);
    await expect(outcome).resolves.toBe('done');
    expect(elapsed).toBe(500);
  });

  it('warns with the route and duration only when the work takes longer, and adds no wait', async () => {
    const warn = vi.spyOn(LoggerService.prototype, 'warn');
    const started = Date.now();
    const call = lastValueFrom(
      interceptor.intercept(
        context,
        handler(timer(700).pipe(map(() => 'late'))),
      ),
    );

    await vi.advanceTimersByTimeAsync(700);

    await expect(call).resolves.toBe('late');
    expect(Date.now() - started).toBe(700);
    expect(warn).toHaveBeenCalledWith(
      'Password reset route exceeded its minimum duration',
      { operation: 'verifyResetCode', elapsedMs: 700 },
    );
  });
});
