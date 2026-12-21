import {
  Injectable,
  NotFoundException,
  BadRequestException,
  UnauthorizedException,
} from '@nestjs/common';
import { t } from '@nestjs/i18n';
import { InjectRepository } from '@nestjs/typeorm';
import { PasswordHasher } from '@nestjs/authentication';
import { Outbox } from '@nestjs/outbox';
import { EntityManager, LessThanOrEqual, MoreThan, Repository } from 'typeorm';
import { User } from '../entities/user.entity.js';
import { PasswordResetCode } from '../entities/password-reset-code.entity.js';
import { PasswordResetRequest } from '../entities/password-reset-request.entity.js';
import { AuthService, IssuedTokens } from '../auth/auth.service.js';
import { getSessionError } from '../auth/session-validation.js';
import { CacheService } from '../../../shared/cache/cache.service.js';
import { SocketGateway } from '../../../shared/socket/socket.gateway.js';
import { LoggerService } from '../../../common/utils/logger.util.js';
import { matchesSha256Hex } from '../../../common/utils/token-hash.util.js';
import { RESET_CODE_TTL_MS, resetAttemptsKey } from './password.constants.js';
import { supportedLocaleOr } from '../../../i18n/i18n.constants.js';
import { resetCodeRequestedMessage } from './consumers/reset-code-email.consumer.js';

const RESEND_COOLDOWN_MS = 2 * 60 * 1000;
const REQUEST_WINDOW_MS = 60 * 60 * 1000;
const MAX_REQUESTS_PER_HOUR = 5;
const MAX_VERIFY_ATTEMPTS = 5;

@Injectable()
export class PasswordService {
  private readonly logger = new LoggerService('forget-password');

  constructor(
    @InjectRepository(User)
    private userRepository: Repository<User>,
    @InjectRepository(PasswordResetCode)
    private resetCodes: Repository<PasswordResetCode>,
    private outbox: Outbox<EntityManager>,
    private cacheService: CacheService,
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
    if (!user || !(await this.resetCodes.existsBy({ userId: user.id }))) {
      return;
    }

    await this.requestResetCode(user, true, locale);
  }

  async verifyResetCode(email: string, code: string): Promise<void> {
    const user = await this.findResettableUser(email);
    const pending =
      user && (await this.resetCodes.findOneBy({ userId: user.id }));

    if (!user || !pending || this.isResetCodeExpired(pending)) {
      throw new UnauthorizedException(t('errors.password.invalidCode'));
    }

    const attemptsKey = resetAttemptsKey(user.id);
    // Every attempt is counted before the code is compared, atomically, so concurrent guesses
    // cannot pass the limit. Fails closed: without Redis no code is checked.
    const attempt = await this.cacheService.incrementOrFail(
      attemptsKey,
      RESET_CODE_TTL_MS / 1000,
    );

    if (
      attempt > MAX_VERIFY_ATTEMPTS ||
      !matchesSha256Hex(code, pending.codeHash)
    ) {
      if (attempt >= MAX_VERIFY_ATTEMPTS) {
        // Only the code that was guessed at: a new one issued meanwhile stays valid.
        await this.resetCodes.delete({
          userId: user.id,
          codeHash: pending.codeHash,
        });
        await this.cacheService.deleteCounter(attemptsKey);
        this.logger.warn('Reset code invalidated after failed attempts', {
          userId: user.id,
        });
      }
      throw new UnauthorizedException(t('errors.password.invalidCode'));
    }

    const verified = await this.resetCodes.update(
      {
        userId: user.id,
        codeHash: pending.codeHash,
        expiresAt: MoreThan(new Date()),
      },
      { verified: true },
    );
    if (!verified.affected) {
      throw new UnauthorizedException(t('errors.password.invalidCode'));
    }
    await this.cacheService.deleteCounter(attemptsKey);

    this.logger.info('Reset code verified successfully', { userId: user.id });
  }

  async resetPassword(
    email: string,
    newPassword: string,
    confirmNewPassword: string,
  ): Promise<IssuedTokens> {
    if (newPassword !== confirmNewPassword) {
      throw new BadRequestException(t('errors.password.mismatch'));
    }

    const user = await this.findResettableUser(email);
    const pending =
      user && (await this.resetCodes.findOneBy({ userId: user.id }));
    if (!user || !pending?.verified || this.isResetCodeExpired(pending)) {
      throw new BadRequestException(t('errors.password.notVerified'));
    }

    const password = await this.passwordHasher.hash(newPassword);
    await this.userRepository.manager.transaction(async (manager) => {
      // Consuming the verified code is the check: two concurrent resets can't both use it.
      const consumed = await manager.delete(PasswordResetCode, {
        userId: user.id,
        codeHash: pending.codeHash,
        verified: true,
        expiresAt: MoreThan(new Date()),
      });
      if (!consumed.affected) {
        throw new BadRequestException(t('errors.password.notVerified'));
      }
      await manager.update(
        User,
        { id: user.id },
        { password, changedPasswordAt: new Date() },
      );
    });

    const tokens = await this.authService.reissueTokens(user);
    this.socketGateway.disconnectUser(user.id);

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
      },
    });

    if (!user) {
      throw new NotFoundException(t('errors.password.userNotFound'));
    }

    const isMatch = await this.authService.verifyPassword(
      user,
      currentPassword,
    );
    if (!isMatch) {
      throw new UnauthorizedException(t('errors.password.currentInvalid'));
    }

    user.password = await this.passwordHasher.hash(newPassword);
    user.changedPasswordAt = new Date();
    await this.userRepository.save(user);

    const tokens = await this.authService.reissueTokens(user);
    this.socketGateway.disconnectUser(user.id);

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

  // The email goes out from the outbox, so known and unknown addresses answer equally fast.
  private async requestResetCode(
    user: User,
    resent: boolean,
    locale: string | undefined,
  ): Promise<void> {
    const queued = await this.userRepository.manager.transaction(
      async (manager) => {
        // Locked, so concurrent requests see each other's throttle state.
        const locked = await manager.findOne(User, {
          where: { id: user.id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!locked) {
          return false;
        }

        const now = Date.now();
        const windowStart = new Date(now - REQUEST_WINDOW_MS);
        const recentRequests = await manager.find(PasswordResetRequest, {
          where: { userId: user.id, requestedAt: MoreThan(windowStart) },
          select: { requestedAt: true },
        });
        const inCooldown = recentRequests.some(
          ({ requestedAt }) => now - requestedAt.getTime() < RESEND_COOLDOWN_MS,
        );
        if (inCooldown || recentRequests.length >= MAX_REQUESTS_PER_HOUR) {
          return false;
        }

        await manager.delete(PasswordResetRequest, {
          userId: user.id,
          requestedAt: LessThanOrEqual(windowStart),
        });
        await manager.insert(PasswordResetRequest, {
          userId: user.id,
          requestedAt: new Date(now),
        });
        await this.outbox.add(
          manager,
          resetCodeRequestedMessage({
            userId: user.id,
            resent,
            locale: supportedLocaleOr(locale),
          }),
        );
        return true;
      },
    );

    if (!queued) {
      this.logger.warn('Reset code request throttled', { userId: user.id });
      return;
    }
    this.outbox.notify();
    this.logger.info('Reset code requested', { userId: user.id });
  }

  // A deactivated account, or one of a suspended company, is treated as unknown: no code, no reset.
  private async findResettableUser(email: string): Promise<User | null> {
    const user = await this.userRepository.findOne({
      where: { email },
      relations: { company: true },
    });
    return user && !getSessionError(user) ? user : null;
  }

  private isResetCodeExpired(pending: PasswordResetCode): boolean {
    return pending.expiresAt.getTime() < Date.now();
  }
}
