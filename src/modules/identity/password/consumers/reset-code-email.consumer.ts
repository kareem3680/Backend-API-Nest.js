import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  NewOutboxMessage,
  OnOutboxMessage,
  type OutboxHandlerContext,
} from '@nestjs/outbox';
import { Repository } from 'typeorm';
import { randomInt } from 'crypto';
import { User } from '../../entities/user.entity.js';
import { getSessionError } from '../../auth/session-validation.js';
import { PasswordResetCode } from '../../entities/password-reset-code.entity.js';
import { ResetCodeMail } from '../mails/reset-code.mail.js';
import { EmailSender } from '../../../../shared/email/email-sender.service.js';
import { CacheService } from '../../../../shared/cache/cache.service.js';
import { LoggerService } from '../../../../common/utils/logger.util.js';
import { sha256Hex } from '../../../../common/utils/token-hash.util.js';
import { RESET_CODE_TTL_MS, resetAttemptsKey } from '../password.constants.js';
import {
  supportedLocaleOr,
  type SupportedLocale,
} from '../../../../i18n/i18n.constants.js';

export const RESET_CODE_REQUESTED = 'password.reset-code-requested';

export interface ResetCodeRequestedPayload {
  userId: string;
  resent: boolean;
  /** The request's language; messages queued before it was added have none. */
  locale?: SupportedLocale;
}

export const resetCodeRequestedMessage = (
  payload: ResetCodeRequestedPayload,
): NewOutboxMessage<ResetCodeRequestedPayload> => ({
  topic: RESET_CODE_REQUESTED,
  payload,
  key: `password-reset:${payload.userId}`,
});

@Injectable()
export class ResetCodeEmailConsumer {
  private readonly logger = new LoggerService('forget-password');

  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(PasswordResetCode)
    private readonly resetCodes: Repository<PasswordResetCode>,
    private readonly cacheService: CacheService,
    private readonly emailSender: EmailSender,
  ) {}

  // The code is generated here, never stored in the outbox: each delivery attempt issues a
  // new code and replaces the previous one, so a retry can't leave a code the user never got.
  @OnOutboxMessage(RESET_CODE_REQUESTED, { consumer: 'reset-code-email' })
  async send(
    { userId, resent, locale }: ResetCodeRequestedPayload,
    { message, signal }: OutboxHandlerContext,
  ): Promise<void> {
    if (Date.now() - message.createdAt > RESET_CODE_TTL_MS) {
      this.logger.warn('Stale reset code request dropped', { userId });
      return;
    }

    const user = await this.userRepository.findOne({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        active: true,
        companyId: true,
        company: { id: true, active: true },
      },
      relations: { company: true },
    });
    if (!user?.email) {
      return;
    }
    // The account may have been deactivated, or its company suspended, since the request.
    if (getSessionError(user)) {
      this.logger.warn('Reset code request dropped: account cannot sign in', {
        userId,
      });
      return;
    }

    const code = randomInt(100000, 1000000).toString();
    await this.resetCodes.upsert(
      {
        userId,
        codeHash: sha256Hex(code),
        expiresAt: new Date(Date.now() + RESET_CODE_TTL_MS),
        verified: false,
      },
      ['userId'],
    );
    await this.cacheService.deleteCounter(resetAttemptsKey(userId));

    await this.emailSender.send('reset-code', ResetCodeMail, {
      to: user.email,
      data: {
        name: user.name,
        code,
        minutes: RESET_CODE_TTL_MS / 60_000,
        resent,
      },
      locale: supportedLocaleOr(locale),
      signal,
    });

    this.logger.info('Reset code sent', { userId });
  }
}
