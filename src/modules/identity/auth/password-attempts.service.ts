import { Injectable } from '@nestjs/common';
import { RedisThrottlerStorage } from '../../../shared/cache/redis-throttler.storage.js';
import { TooManyAttemptsException } from '../../../common/exceptions/too-many-attempts.exception.js';
import { sha256Hex } from '../../../common/utils/token-hash.util.js';
import { LoggerService } from '../../../common/utils/logger.util.js';

const MAX_FAILED_ATTEMPTS = 10;
const WINDOW_MS = 15 * 60 * 1000;
const LIMITER = 'password-attempts';

// Hashed, because the email is personal data and keys can show up in logs and Redis tools.
export const logInAttemptsKey = (email: string, ip: string): string =>
  `log-in:${sha256Hex(JSON.stringify([email, ip]))}`;

export const currentPasswordAttemptsKey = (userId: string): string =>
  `current-password:${userId}`;

/**
 * Limits password guessing. Log-in counts per account and address, whether or not the account
 * exists: a stranger who guesses is stopped, and the owner still signs in from elsewhere.
 */
@Injectable()
export class PasswordAttempts {
  private readonly logger = new LoggerService('auth');

  constructor(private readonly storage: RedisThrottlerStorage) {}

  /**
   * Runs the check unless the key is over its limit. The attempt is counted first, atomically,
   * so concurrent guesses cannot pass the limit together; a right password clears the count.
   */
  async guard(key: string, check: () => Promise<boolean>): Promise<boolean> {
    const { isBlocked, timeToBlockExpire } = await this.storage.increment(
      key,
      WINDOW_MS,
      MAX_FAILED_ATTEMPTS,
      WINDOW_MS,
      LIMITER,
    );
    if (isBlocked) {
      this.logger.warn('Password check refused: too many failed attempts');
      throw new TooManyAttemptsException(timeToBlockExpire);
    }

    const valid = await check();
    if (valid) {
      await this.storage.reset(key, LIMITER);
    }
    return valid;
  }
}
