import {
  Injectable,
  NotFoundException,
  BadRequestException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { PasswordHasher } from '@nestjs/authentication';
import { Repository } from 'typeorm';
import { randomInt } from 'crypto';
import { User } from '../entities/user.entity.js';
import { AuthService, IssuedTokens } from '../auth/auth.service.js';
import { EmailService } from '../../../shared/email/email.service.js';
import { CacheService } from '../../../shared/cache/cache.service.js';
import { SocketGateway } from '../../../shared/socket/socket.gateway.js';
import { LoggerService } from '../../../common/utils/logger.util.js';
import {
  matchesSha256Hex,
  sha256Hex,
} from '../../../common/utils/token-hash.util.js';

const RESET_CODE_TTL_MS = 10 * 60 * 1000;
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
    private emailService: EmailService,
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

    await this.issueResetCode(user, 'Reset your password', 'your reset code');
  }

  async resendResetCode(email: string): Promise<void> {
    const user = await this.userRepository.findOne({ where: { email } });
    if (!user || !user.passwordResetCode) {
      return;
    }

    await this.issueResetCode(
      user,
      'Reset your password (Resent Code)',
      'your new reset code',
    );
  }

  async verifyResetCode(email: string, code: string): Promise<void> {
    const user = await this.userRepository.findOne({ where: { email } });

    if (!user || !user.passwordResetCode || this.isResetCodeExpired(user)) {
      throw new UnauthorizedException(INVALID_CODE_MESSAGE);
    }

    const attemptsKey = this.attemptsKey(user.id);
    // Fails closed: without Redis the attempt limit cannot be enforced, so no code is checked.
    const attempts =
      (await this.cacheService.getOrFail<number>(attemptsKey)) ?? 0;

    if (
      attempts >= MAX_VERIFY_ATTEMPTS ||
      !matchesSha256Hex(code, user.passwordResetCode)
    ) {
      const failedAttempts = attempts + 1;
      if (failedAttempts >= MAX_VERIFY_ATTEMPTS) {
        this.clearResetCode(user);
        await this.userRepository.save(user);
        await this.cacheService.del(attemptsKey);
        this.logger.warn('Reset code invalidated after failed attempts', {
          userId: user.id,
        });
      } else {
        await this.cacheService.setOrFail(
          attemptsKey,
          failedAttempts,
          RESET_CODE_TTL_MS / 1000,
        );
      }
      throw new UnauthorizedException(INVALID_CODE_MESSAGE);
    }

    user.passwordResetCodeVerified = true;
    await this.userRepository.save(user);
    await this.cacheService.del(attemptsKey);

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

  private async issueResetCode(
    user: User,
    subject: string,
    codeLabel: string,
  ): Promise<void> {
    const now = Date.now();
    const recentRequests = (user.resetCodeRequests || [])
      .map((t) => new Date(t))
      .filter((t) => t.getTime() > now - 60 * 60 * 1000);

    const inCooldown =
      user.lastResetCodeSentAt !== null &&
      now - user.lastResetCodeSentAt.getTime() < RESEND_COOLDOWN_MS;

    if (inCooldown || recentRequests.length >= MAX_REQUESTS_PER_HOUR) {
      this.logger.warn('Reset code request throttled', { userId: user.id });
      return;
    }

    const resetCode = randomInt(100000, 1000000).toString();

    user.passwordResetCode = sha256Hex(resetCode);
    user.passwordResetCodeExpiresAt = new Date(now + RESET_CODE_TTL_MS);
    user.passwordResetCodeVerified = false;
    user.lastResetCodeSentAt = new Date(now);
    user.resetCodeRequests = [...recentRequests, new Date(now)];

    await this.userRepository.save(user);
    await this.cacheService.del(this.attemptsKey(user.id));

    try {
      await this.emailService.sendEmail({
        email: user.email!,
        subject,
        message: `Hello ${user.name}, ${codeLabel} is ${resetCode}. It expires in 10 minutes.`,
      });
      this.logger.info('Reset code sent successfully', { userId: user.id });
    } catch (error) {
      this.clearResetCode(user);
      await this.userRepository.save(user);
      this.logger.error('Reset code email failed', {
        userId: user.id,
        error: (error as Error).message,
      });
    }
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

  private attemptsKey(userId: string): string {
    return `password-reset:attempts:${userId}`;
  }
}
