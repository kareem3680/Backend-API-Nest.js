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
import { EmailChangeCodeMail } from '../mails/email-change-code.mail.js';
import { EmailSender } from '../../../../shared/email/email-sender.service.js';
import { LoggerService } from '../../../../common/utils/logger.util.js';
import {
  supportedLocaleOr,
  type SupportedLocale,
} from '../../../../i18n/i18n.constants.js';

export const EMAIL_CHANGE_CODE_REQUESTED =
  'profile.email-change-code-requested';

export interface EmailChangeCodeRequestedPayload {
  userId: string;
  locale: SupportedLocale;
}

export const emailChangeCodeRequestedMessage = (
  payload: EmailChangeCodeRequestedPayload,
): NewOutboxMessage<EmailChangeCodeRequestedPayload> => ({
  topic: EMAIL_CHANGE_CODE_REQUESTED,
  payload,
  key: `email-change:${payload.userId}`,
});

@Injectable()
export class EmailChangeCodeConsumer {
  private readonly logger = new LoggerService('profile');

  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly verification: VerificationService,
    private readonly emailSender: EmailSender,
  ) {}

  // The new address is read from the pending request, so the outbox row holds no address, and
  // each delivery attempt issues a new code, as for password reset.
  @OnOutboxMessage(EMAIL_CHANGE_CODE_REQUESTED, {
    consumer: 'email-change-code-email',
  })
  async send(
    { userId, locale }: EmailChangeCodeRequestedPayload,
    { message, signal }: OutboxHandlerContext,
  ): Promise<void> {
    if (Date.now() - message.createdAt > VERIFICATION_CODE_TTL_MS) {
      this.logger.warn('Stale email change code request dropped', { userId });
      return;
    }

    const user = await this.userRepository.findOne({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        active: true,
        companyId: true,
        company: { id: true, active: true },
      },
      relations: { company: true },
    });
    if (getSessionError(user)) {
      this.logger.warn(
        'Email change code request dropped: account cannot sign in',
        { userId },
      );
      return;
    }

    const issued = await this.verification.issueCode(userId, 'email-change');
    if (!issued?.newEmail) {
      this.logger.warn(
        'Email change code request dropped: request invalidated',
        {
          userId,
        },
      );
      return;
    }

    await this.emailSender.send('email-change-code', EmailChangeCodeMail, {
      to: issued.newEmail,
      data: {
        name: user!.name,
        code: issued.code,
        minutes: VERIFICATION_CODE_TTL_MS / 60_000,
      },
      locale: supportedLocaleOr(locale),
      signal,
    });

    this.logger.info('Email change code sent', { userId });
  }
}
