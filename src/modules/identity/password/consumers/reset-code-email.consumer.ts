import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  NewOutboxMessage,
  OnOutboxMessage,
  type OutboxHandlerContext,
} from '@nestjs/outbox';
import { Repository } from 'typeorm';
import { User } from '../../entities/user.entity.js';
import { getSessionError } from '../../auth/session-validation.js';
import { VerificationService } from '../../verification/verification.service.js';
import { VERIFICATION_CODE_TTL_MS } from '../../verification/verification.constants.js';
import { ResetCodeMail } from '../mails/reset-code.mail.js';
import { EmailSender } from '../../../../shared/email/email-sender.service.js';
import { LoggerService } from '../../../../common/utils/logger.util.js';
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
    private readonly verification: VerificationService,
    private readonly emailSender: EmailSender,
  ) {}

  // The code is generated here, never stored in the outbox: each delivery attempt issues a
  // new code and replaces the previous one, so a retry can't leave a code the user never got.
  @OnOutboxMessage(RESET_CODE_REQUESTED, { consumer: 'reset-code-email' })
  async send(
    { userId, resent, locale }: ResetCodeRequestedPayload,
    { message, signal }: OutboxHandlerContext,
  ): Promise<void> {
    if (Date.now() - message.createdAt > VERIFICATION_CODE_TTL_MS) {
      this.logger.warn('Stale reset code request dropped', { userId });
      return;
    }

    // The code first, then the address: an email change commits its own invalidation, so it
    // either lands before this read (the new address is read) or deletes the code issued here.
    const issued = await this.verification.issueCode(userId, 'password-reset');
    if (!issued) {
      this.logger.warn('Reset code request dropped: request invalidated', {
        userId,
      });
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

    await this.emailSender.send('reset-code', ResetCodeMail, {
      to: user.email,
      data: {
        name: user.name,
        code: issued.code,
        minutes: VERIFICATION_CODE_TTL_MS / 60_000,
        resent,
      },
      locale: supportedLocaleOr(locale),
      signal,
    });

    this.logger.info('Reset code sent', { userId });
  }
}
