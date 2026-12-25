import {
  Injectable,
  NotFoundException,
  BadRequestException,
  UnauthorizedException,
} from '@nestjs/common';
import { t } from '@nestjs/i18n';
import { InjectRepository } from '@nestjs/typeorm';
import { PasswordHasher } from '@nestjs/authentication';
import { EntityManager, Repository } from 'typeorm';
import { User } from '../entities/user.entity.js';
import { Company } from '../entities/company.entity.js';
import { UserFcmToken } from '../entities/user-fcm-token.entity.js';
import { AuthService, IssuedTokens } from '../auth/auth.service.js';
import { endSessions } from '../auth/end-sessions.js';
import { getSessionError } from '../auth/session-validation.js';
import { VerificationService } from '../verification/verification.service.js';
import { SocketGateway } from '../../../shared/socket/socket.gateway.js';
import { LoggerService } from '../../../common/utils/logger.util.js';
import { supportedLocaleOr } from '../../../i18n/i18n.constants.js';
import { resetCodeRequestedMessage } from './consumers/reset-code-email.consumer.js';

const PURPOSE = 'password-reset';

@Injectable()
export class PasswordService {
  private readonly logger = new LoggerService('forget-password');

  constructor(
    @InjectRepository(User)
    private userRepository: Repository<User>,
    private verification: VerificationService,
    private socketGateway: SocketGateway,
    private authService: AuthService,
    private passwordHasher: PasswordHasher,
  ) {}

  async sendResetCode(email: string, locale?: string): Promise<void> {
    const user = await this.findResettableUser(email);
    if (!user) {
      return;
    }

    await this.requestResetCode(user, false, locale);
  }

  async resendResetCode(email: string, locale?: string): Promise<void> {
    const user = await this.findResettableUser(email);
    if (
      !user ||
      !(await this.verification.hasPendingRequest(user.id, PURPOSE))
    ) {
      return;
    }

    await this.requestResetCode(user, true, locale);
  }

  /** Returns the token that authorizes `resetPassword`, and nothing else. */
  async verifyResetCode(email: string, code: string): Promise<string> {
    const user = await this.findResettableUser(email);
    const token =
      user && (await this.verification.verifyCode(user.id, PURPOSE, code));
    if (!user || !token) {
      throw new UnauthorizedException(t('errors.password.invalidCode'));
    }

    this.logger.info('Reset code verified successfully', { userId: user.id });
    return token;
  }

  async resetPassword(
    email: string,
    verificationToken: string,
    newPassword: string,
    confirmNewPassword: string,
  ): Promise<IssuedTokens> {
    if (newPassword !== confirmNewPassword) {
      throw new BadRequestException(t('errors.password.mismatch'));
    }

    const user = await this.findResettableUser(email);
    if (!user) {
      throw new BadRequestException(t('errors.password.notVerified'));
    }

    // A cheap read first, so a wrong token costs no password hash; the token is still spent
    // atomically in the transaction below.
    if (
      !(await this.verification.hasValidToken(
        user.id,
        PURPOSE,
        verificationToken,
      ))
    ) {
      throw new BadRequestException(t('errors.password.notVerified'));
    }

    const password = await this.passwordHasher.hash(newPassword);
    const changedPasswordAt = new Date();
    const sessionVersion = await this.changePassword(async (manager) => {
      if (!(await this.lockResettable(manager, user))) {
        throw new BadRequestException(t('errors.password.notVerified'));
      }
      const consumed = await this.verification.consumeToken(
        manager,
        user.id,
        PURPOSE,
        verificationToken,
      );
      if (!consumed) {
        throw new BadRequestException(t('errors.password.notVerified'));
      }
      await manager.update(
        User,
        { id: user.id },
        { password, changedPasswordAt },
      );
      return user.id;
    });
    // The new tokens carry the versions just written, so ending the earlier sessions, now or
    // through a change that committed before this one, cannot end this one.
    Object.assign(user, { changedPasswordAt, sessionVersion });

    const tokens = await this.authService.issueTokens(user);
    this.socketGateway.disconnectSessions(user.id, sessionVersion - 1);

    this.logger.info('Password reset successful', { userId: user.id });

    return tokens;
  }

  async updateMyPassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    newPasswordConfirm: string,
  ): Promise<{
    user: Record<string, unknown>;
    accessToken: string;
    refreshToken: string;
  }> {
    if (newPassword !== newPasswordConfirm) {
      throw new BadRequestException(t('errors.password.newMismatch'));
    }

    const user = await this.userRepository.findOne({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        password: true,
        role: true,
        companyId: true,
        active: true,
        changedPasswordAt: true,
        sessionVersion: true,
      },
    });

    if (!user) {
      throw new NotFoundException(t('errors.password.userNotFound'));
    }

    const isMatch = await this.authService.verifyCurrentPassword(
      user,
      currentPassword,
    );
    if (!isMatch) {
      throw new UnauthorizedException(t('errors.password.currentInvalid'));
    }

    const verifiedHash = user.password;
    const password = await this.passwordHasher.hash(newPassword);
    const changedPasswordAt = new Date();
    const sessionVersion = await this.changePassword(async (manager) => {
      // Only replaces the password just verified: a reset or change committed since then stays,
      // and this change writes nothing, as if the current password were wrong.
      const updated = await manager.update(
        User,
        { id: user.id, password: verifiedHash },
        { password, changedPasswordAt },
      );
      if (updated.affected !== 1) {
        throw new UnauthorizedException(t('errors.password.currentInvalid'));
      }
      return user.id;
    });
    Object.assign(user, { password, changedPasswordAt, sessionVersion });

    const tokens = await this.authService.issueTokens(user);
    this.socketGateway.disconnectSessions(user.id, sessionVersion - 1);

    this.logger.info('Password updated successfully', { userId: user.id });

    return {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
  }

  // Everything the old password opened ends in the transaction that replaces it: sessions,
  // pending codes and tokens, and the push devices, which would otherwise keep receiving the
  // account's notifications. Returns the account's new session version.
  private async changePassword(
    write: (manager: EntityManager) => Promise<string>,
  ): Promise<number> {
    return this.userRepository.manager.transaction(async (manager) => {
      const userId = await write(manager);
      const versions = await endSessions(manager, [userId]);
      await manager.delete(UserFcmToken, { userId });
      await this.verification.invalidateAll(manager, userId);
      return versions.get(userId)!;
    });
  }

  // The email goes out from the outbox, so the request itself does no slow work.
  private async requestResetCode(
    user: User,
    resent: boolean,
    locale: string | undefined,
  ): Promise<void> {
    const queued = await this.verification.request(
      user.id,
      PURPOSE,
      resetCodeRequestedMessage({
        userId: user.id,
        resent,
        locale: supportedLocaleOr(locale),
      }),
    );

    if (!queued) {
      this.logger.warn('Reset code request throttled', { userId: user.id });
      return;
    }
    this.logger.info('Reset code requested', { userId: user.id });
  }

  // Checks the account again inside the transaction. Its company is locked first, then the
  // account, as suspension and deletion do: one that started earlier is waited for and refuses
  // the reset, and one that starts later waits until the reset has committed.
  private async lockResettable(
    manager: EntityManager,
    { id, companyId }: User,
  ): Promise<boolean> {
    const company = companyId
      ? await manager.findOne(Company, {
          where: { id: companyId },
          lock: { mode: 'pessimistic_read' },
        })
      : null;
    const user = await manager.findOne(User, {
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!user || user.companyId !== companyId) {
      return false;
    }
    user.company = company;
    return !getSessionError(user);
  }

  // A deactivated account, or one of a suspended company, is treated as unknown: no code, no reset.
  private async findResettableUser(email: string): Promise<User | null> {
    const user = await this.userRepository.findOne({
      where: { email },
      relations: { company: true },
    });
    return user && !getSessionError(user) ? user : null;
  }
}
