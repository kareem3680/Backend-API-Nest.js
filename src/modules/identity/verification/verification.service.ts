import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { NewOutboxMessage, Outbox } from '@nestjs/outbox';
import {
  EntityManager,
  IsNull,
  LessThanOrEqual,
  MoreThan,
  Not,
  Repository,
} from 'typeorm';
import { randomBytes, randomInt } from 'crypto';
import { User } from '../entities/user.entity.js';
import { VerificationCode } from '../entities/verification-code.entity.js';
import { VerificationRequest } from '../entities/verification-request.entity.js';
import { CacheService } from '../../../shared/cache/cache.service.js';
import { LoggerService } from '../../../common/utils/logger.util.js';
import {
  equalHex,
  hmacSha256Hex,
  sha256Hex,
} from '../../../common/utils/token-hash.util.js';
import { otpHmacSecret } from '../../../config/otp.config.js';
import {
  VERIFICATION_CODE_TTL_MS,
  VERIFICATION_TOKEN_TTL_MS,
  verificationAttemptsKey,
  type VerificationPurpose,
} from './verification.constants.js';

const RESEND_COOLDOWN_MS = 2 * 60 * 1000;
const REQUEST_WINDOW_MS = 60 * 60 * 1000;
const MAX_REQUESTS_PER_HOUR = 5;
const MAX_VERIFY_ATTEMPTS = 5;

// The purpose is part of the hash, so a token can only match a row of the purpose it was issued for.
const tokenHash = (purpose: VerificationPurpose, token: string): string =>
  sha256Hex(`${purpose}:${token}`);

// Anyone who knows an address can request a password reset, so a new code must not take away a
// token its owner already verified. An email change replaces both: its token carries the address.
const KEEPS_VERIFIED_TOKEN: Record<VerificationPurpose, boolean> = {
  'password-reset': true,
  'email-change': false,
};
const tokenReset = (purpose: VerificationPurpose) =>
  KEEPS_VERIFIED_TOKEN[purpose]
    ? {}
    : { tokenHash: null, tokenExpiresAt: null };

/**
 * One-time codes for sensitive account changes: a code is emailed, its verification issues a
 * short-lived token bound to the user and the purpose, and the change consumes that token.
 */
@Injectable()
export class VerificationService {
  private readonly logger = new LoggerService('verification');
  private readonly codeKey: string;

  constructor(
    @InjectRepository(VerificationCode)
    private readonly codes: Repository<VerificationCode>,
    private readonly outbox: Outbox<EntityManager>,
    private readonly cacheService: CacheService,
    configService: ConfigService,
  ) {
    // Read at construction, so a missing or weak secret stops the app at startup.
    this.codeKey = otpHmacSecret(configService);
  }

  /**
   * Records the request and queues the message that emails the code, in one transaction; false
   * when throttled. Replaces the pending code of this purpose, and its token unless the purpose
   * keeps a verified token.
   */
  async request(
    userId: string,
    purpose: VerificationPurpose,
    message: NewOutboxMessage<unknown>,
    newEmail: string | null = null,
  ): Promise<boolean> {
    const queued = await this.codes.manager.transaction(async (manager) => {
      // Locked, so concurrent requests see each other's throttle state.
      const locked = await manager.findOne(User, {
        where: { id: userId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!locked) {
        return false;
      }

      const now = Date.now();
      const windowStart = new Date(now - REQUEST_WINDOW_MS);
      const recentRequests = await manager.find(VerificationRequest, {
        where: { userId, purpose, requestedAt: MoreThan(windowStart) },
        select: { requestedAt: true },
      });
      const inCooldown = recentRequests.some(
        ({ requestedAt }) => now - requestedAt.getTime() < RESEND_COOLDOWN_MS,
      );
      if (inCooldown || recentRequests.length >= MAX_REQUESTS_PER_HOUR) {
        return false;
      }

      await manager.delete(VerificationRequest, {
        userId,
        purpose,
        requestedAt: LessThanOrEqual(windowStart),
      });
      await manager.insert(VerificationRequest, {
        userId,
        purpose,
        requestedAt: new Date(now),
      });
      await manager.upsert(
        VerificationCode,
        {
          userId,
          purpose,
          codeHash: null,
          expiresAt: new Date(now + VERIFICATION_CODE_TTL_MS),
          ...tokenReset(purpose),
          newEmail,
        },
        ['userId', 'purpose'],
      );
      await this.outbox.add(manager, message);
      return true;
    });

    if (queued) {
      this.outbox.notify();
    }
    return queued;
  }

  async hasPendingRequest(
    userId: string,
    purpose: VerificationPurpose,
  ): Promise<boolean> {
    return this.codes.existsBy({ userId, purpose });
  }

  /**
   * Makes the code to email, replacing the previous code, and the token as `request` does. Null
   * when the request is gone: replaced by nothing because the account changed meanwhile.
   */
  async issueCode(
    userId: string,
    purpose: VerificationPurpose,
  ): Promise<{ code: string; newEmail: string | null } | null> {
    const code = randomInt(100000, 1000000).toString();
    const result = await this.codes
      .createQueryBuilder()
      .update(VerificationCode)
      .set({
        codeHash: this.codeHash(userId, purpose, code),
        expiresAt: new Date(Date.now() + VERIFICATION_CODE_TTL_MS),
        ...tokenReset(purpose),
      })
      .where({ userId, purpose })
      .returning(['newEmail'])
      .execute();
    const [row] = result.raw as { new_email: string | null }[];
    if (!row) {
      return null;
    }

    await this.cacheService.deleteCounter(
      verificationAttemptsKey(purpose, userId),
    );
    return { code, newEmail: row.new_email };
  }

  /**
   * The token that authorizes the change, or null when the code is wrong, used or expired. The
   * code is cleared as its token is issued, and the token replaces any earlier one.
   */
  async verifyCode(
    userId: string,
    purpose: VerificationPurpose,
    code: string,
  ): Promise<string | null> {
    const pending = await this.codes.findOneBy({
      userId,
      purpose,
      codeHash: Not(IsNull()),
      expiresAt: MoreThan(new Date()),
    });
    if (!pending?.codeHash) {
      return null;
    }

    const attemptsKey = verificationAttemptsKey(purpose, userId);
    // Every attempt is counted before the code is compared, atomically, so concurrent guesses
    // cannot pass the limit. Fails closed: without Redis no code is checked.
    const attempt = await this.cacheService.incrementOrFail(
      attemptsKey,
      VERIFICATION_CODE_TTL_MS / 1000,
    );

    if (
      attempt > MAX_VERIFY_ATTEMPTS ||
      !equalHex(this.codeHash(userId, purpose, code), pending.codeHash)
    ) {
      if (attempt >= MAX_VERIFY_ATTEMPTS) {
        // Only the code that was guessed at: a new one issued meanwhile stays valid, and so does
        // a token verified earlier.
        const removed = await this.codes.delete({
          userId,
          purpose,
          codeHash: pending.codeHash,
          tokenHash: IsNull(),
        });
        if (!removed.affected) {
          await this.codes.update(
            { userId, purpose, codeHash: pending.codeHash },
            { codeHash: null },
          );
        }
        await this.cacheService.deleteCounter(attemptsKey);
        this.logger.warn('Code invalidated after failed attempts', {
          userId,
          purpose,
        });
      }
      return null;
    }

    const token = randomBytes(32).toString('base64url');
    // Conditional on the code, which it clears, so one code yields one token even under
    // concurrent requests.
    const verified = await this.codes.update(
      {
        userId,
        purpose,
        codeHash: pending.codeHash,
        expiresAt: MoreThan(new Date()),
      },
      {
        codeHash: null,
        tokenHash: tokenHash(purpose, token),
        tokenExpiresAt: new Date(Date.now() + VERIFICATION_TOKEN_TTL_MS),
      },
    );
    if (!verified.affected) {
      return null;
    }
    await this.cacheService.deleteCounter(attemptsKey);

    this.logger.info('Code verified', { userId, purpose });
    return token;
  }

  /** Whether the token would be accepted now, without spending it. */
  async hasValidToken(
    userId: string,
    purpose: VerificationPurpose,
    token: string,
  ): Promise<boolean> {
    return this.codes.existsBy({
      userId,
      purpose,
      tokenHash: tokenHash(purpose, token),
      tokenExpiresAt: MoreThan(new Date()),
    });
  }

  /**
   * Spends the token inside the change's transaction; null when it is wrong, used or expired.
   * The delete is the check, so two concurrent changes cannot both use one token. The user row is
   * locked first, as in `request` and every password change, so they cannot deadlock.
   */
  async consumeToken(
    manager: EntityManager,
    userId: string,
    purpose: VerificationPurpose,
    token: string,
  ): Promise<{ newEmail: string | null } | null> {
    await manager.findOne(User, {
      where: { id: userId },
      select: { id: true },
      lock: { mode: 'pessimistic_write' },
    });
    const result = await manager
      .createQueryBuilder()
      .delete()
      .from(VerificationCode)
      .where({
        userId,
        purpose,
        tokenHash: tokenHash(purpose, token),
        tokenExpiresAt: MoreThan(new Date()),
      })
      .returning(['newEmail'])
      .execute();
    const [row] = result.raw as { new_email: string | null }[];
    return row ? { newEmail: row.new_email } : null;
  }

  // A 6-digit code has too few values for a plain hash: keyed, a database read alone reveals
  // nothing. The JSON array keeps the fields apart, so no two inputs share a digest.
  private codeHash(
    userId: string,
    purpose: VerificationPurpose,
    code: string,
  ): string {
    return hmacSha256Hex(this.codeKey, JSON.stringify([userId, purpose, code]));
  }

  /** Called when the password or email changes: no code or token issued before stays usable. */
  async invalidateAll(manager: EntityManager, userId: string): Promise<void> {
    await manager.delete(VerificationCode, { userId });
  }
}
