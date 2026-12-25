import { HttpException, HttpStatus } from '@nestjs/common';
import { t } from '@nestjs/i18n';

/** A 429 whose wait the exception filter sends as Retry-After. */
export class TooManyAttemptsException extends HttpException {
  constructor(readonly retryAfterSeconds: number) {
    super(t('errors.auth.tooManyAttempts'), HttpStatus.TOO_MANY_REQUESTS);
  }
}
