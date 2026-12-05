import {
  Injectable,
  NotFoundException,
  BadRequestException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { PasswordHasher } from '@nestjs/authentication';
import { Outbox } from '@nestjs/outbox';
import { EntityManager, Repository } from 'typeorm';
import { User } from '../entities/user.entity.js';
import { AuthService, IssuedTokens } from '../auth/auth.service.js';
import { CacheService } from '../../../shared/cache/cache.service.js';
import { SocketGateway } from '../../../shared/socket/socket.gateway.js';
import { LoggerService } from '../../../common/utils/logger.util.js';
import { matchesSha256Hex } from '../../../common/utils/token-hash.util.js';
import { RESET_CODE_TTL_MS, resetAttemptsKey } from './password.constants.js';
import { resetCodeRequestedMessage } from './consumers/reset-code-email.consumer.js';

const RESEND_COOLDOWN_MS = 2 * 60 * 1000;
const MAX_REQUESTS_PER_HOUR = 5;
const MAX_VERIFY_ATTEMPTS = 5;
const INVALID_CODE_MESSAGE = 'Invalid or expired reset code';

@Injectable()
export class PasswordService {
  private readonly logger = new LoggerService('forget-password');

  constructor(
    @InjectRepository(User)
    private userRepository: Repository<User>,
    private outbox: Outbox<EntityManager>,
    private cacheService: CacheService,
    private socketGateway: SocketGateway,
    private authService: AuthService,
    private passwordHasher: PasswordHasher,
  ) {}

  async sendResetCode(email: string): Promise<void> {
    const user = await this.userRepository.findOne({ where: { email } });
    if (!user) {
      return;
    }

    await this.requestResetCode(user, false);
  }

  async resendResetCode(email: string): Promise<void> {
    const user = await this.userRepository.findOne({ where: { email } });
    if (!user || !user.passwordResetCode) {
      return;
    }

    await this.requestResetCode(user, true);
  }

  async verifyResetCode(email: string, code: string): Promise<void> {
    const user = await this.userRepository.findOne({ where: { email } });

    if (!user || !user.passwordResetCode || this.isResetCodeExpired(user)) {
      throw new UnauthorizedException(INVALID_CODE_MESSAGE);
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
      !matchesSha256Hex(code, user.passwordResetCode)
    ) {
      if (attempt >= MAX_VERIFY_ATTEMPTS) {
        this.clearResetCode(user);
        await this.userRepository.save(user);
        await this.cacheService.deleteCounter(attemptsKey);
        this.logger.warn('Reset code invalidated after failed attempts', {
          userId: user.id,
        });
      }
      throw new UnauthorizedException(INVALID_CODE_MESSAGE);
    }

    user.passwordResetCodeVerified = true;
    await this.userRepository.save(user);
    await this.cacheService.deleteCounter(attemptsKey);

    this.logger.info('Reset code verified successfully', { userId: user.id });
  }

  async resetPassword(
    email: string,
    newPassword: string,
    confirmNewPassword: string,
  ): Promise<IssuedTokens> {
    if (newPassword !== confirmNewPassword) {
      throw new BadRequestException('Passwords do not match');
    }

    const user = await this.userRepository.findOne({ where: { email } });
    if (
      !user ||
      !user.passwordResetCodeVerified ||
      this.isResetCodeExpired(user)
    ) {
      throw new BadRequestException('Reset code is not verified');
    }

    user.password = await this.passwordHasher.hash(newPassword);
    user.changedPasswordAt = new Date();
    this.clearResetCode(user);
    await this.userRepository.save(user);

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
      throw new BadRequestException('New passwords do not match');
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
      throw new NotFoundException('User not found');
    }

    const isMatch = await this.authService.verifyPassword(
      user,
      currentPassword,
    );
    if (!isMatch) {
      throw new UnauthorizedException('Current password is invalid');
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
  private async requestResetCode(user: User, resent: boolean): Promise<void> {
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
        const recentRequests = (locked.resetCodeRequests || [])
          .map((t) => new Date(t))
          .filter((t) => t.getTime() > now - 60 * 60 * 1000);
        const inCooldown =
          locked.lastResetCodeSentAt !== null &&
          now - locked.lastResetCodeSentAt.getTime() < RESEND_COOLDOWN_MS;
        if (inCooldown || recentRequests.length >= MAX_REQUESTS_PER_HOUR) {
          return false;
        }

        await manager.update(
          User,
          { id: user.id },
          {
            lastResetCodeSentAt: new Date(now),
            resetCodeRequests: [...recentRequests, new Date(now)],
          },
        );
        await this.outbox.add(
          manager,
          resetCodeRequestedMessage({ userId: user.id, resent }),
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

  private isResetCodeExpired(user: User): boolean {
    return (
      !user.passwordResetCodeExpiresAt ||
      user.passwordResetCodeExpiresAt.getTime() < Date.now()
    );
  }

  private clearResetCode(user: User): void {
    user.passwordResetCode = null;
    user.passwordResetCodeExpiresAt = null;
    user.passwordResetCodeVerified = null;
  }
}
