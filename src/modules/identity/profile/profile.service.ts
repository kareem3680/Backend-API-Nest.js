import {
  Injectable,
  NotFoundException,
  BadRequestException,
  HttpException,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import { t } from '@nestjs/i18n';
import { InjectRepository } from '@nestjs/typeorm';
import { Outbox } from '@nestjs/outbox';
import { EntityManager, Repository } from 'typeorm';
import { plainToInstance } from 'class-transformer';
import { User } from '../entities/user.entity.js';
import { UpdateProfileDto } from './dto/update-profile.dto.js';
import { ProfileResponseDto } from './dto/profile-response.dto.js';
import { AuthService } from '../auth/auth.service.js';
import { VerificationService } from '../verification/verification.service.js';
import { LoggerService } from '../../../common/utils/logger.util.js';
import { violatedUniqueProperty } from '../../../common/utils/unique-violation.util.js';
import { supportedLocaleOr } from '../../../i18n/i18n.constants.js';
import { emailChangeCodeRequestedMessage } from './consumers/email-change-code.consumer.js';
import { emailChangedMessage } from './consumers/email-changed.consumer.js';

const PURPOSE = 'email-change';

@Injectable()
export class ProfileService {
  private readonly logger = new LoggerService('profile');

  constructor(
    @InjectRepository(User)
    private userRepository: Repository<User>,
    private authService: AuthService,
    private verification: VerificationService,
    private outbox: Outbox<EntityManager>,
  ) {}

  async getMyProfile(userId: string): Promise<ProfileResponseDto> {
    const user = await this.findProfileOrFail(userId);
    this.logger.info('Fetched user profile', { userId });
    return this.toResponse(user);
  }

  async updateMyProfile(
    userId: string,
    updateData: UpdateProfileDto,
  ): Promise<ProfileResponseDto> {
    const { name, phone, profileImage } = updateData;

    const updateFields: Record<string, unknown> = {};
    if (name) updateFields.name = name;
    if (phone) updateFields.phone = phone;
    if (profileImage) updateFields.profileImage = profileImage;

    await this.userRepository.update(userId, updateFields);

    const user = await this.findProfileOrFail(userId);
    this.logger.info('Updated user profile', { userId });
    return this.toResponse(user);
  }

  /** Emails a code to the new address; the password proves the request comes from the owner. */
  async requestEmailChange(
    userId: string,
    newEmail: string,
    currentPassword: string,
    locale?: string,
  ): Promise<void> {
    const user = await this.userRepository.findOne({
      where: { id: userId },
      select: { id: true, email: true, password: true },
    });
    if (!user) {
      throw new NotFoundException(
        t('errors.profile.notFound', { args: { id: userId } }),
      );
    }
    if (
      !(await this.authService.verifyCurrentPassword(user, currentPassword))
    ) {
      throw new UnauthorizedException(t('errors.password.currentInvalid'));
    }
    if (user.email === newEmail) {
      throw new BadRequestException(t('errors.profile.sameEmail'));
    }
    if (await this.userRepository.existsBy({ email: newEmail })) {
      throw new BadRequestException(t('errors.profile.emailInUse'));
    }

    const queued = await this.verification.request(
      userId,
      PURPOSE,
      emailChangeCodeRequestedMessage({
        userId,
        locale: supportedLocaleOr(locale),
      }),
      newEmail,
    );
    if (!queued) {
      this.logger.warn('Email change code request throttled', { userId });
      throw new HttpException(
        t('errors.profile.tooManyRequests'),
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    this.logger.info('Email change code requested', { userId });
  }

  /** Returns the token that authorizes `changeEmail`, and nothing else. */
  async verifyEmailChange(userId: string, code: string): Promise<string> {
    const token = await this.verification.verifyCode(userId, PURPOSE, code);
    if (!token) {
      throw new UnauthorizedException(t('errors.profile.invalidCode'));
    }
    this.logger.info('Email change code verified', { userId });
    return token;
  }

  async changeEmail(
    userId: string,
    verificationToken: string,
    locale?: string,
  ): Promise<ProfileResponseDto> {
    await this.userRepository.manager.transaction(async (manager) => {
      const consumed = await this.verification.consumeToken(
        manager,
        userId,
        PURPOSE,
        verificationToken,
      );
      if (!consumed?.newEmail) {
        throw new BadRequestException(t('errors.profile.notVerified'));
      }

      const previous = await manager.findOne(User, {
        where: { id: userId },
        select: { id: true, email: true },
        lock: { mode: 'pessimistic_write' },
      });
      if (!previous) {
        throw new NotFoundException(
          t('errors.profile.notFound', { args: { id: userId } }),
        );
      }

      await manager
        .update(User, { id: userId }, { email: consumed.newEmail })
        .catch((error: unknown) => {
          if (
            violatedUniqueProperty(error, this.userRepository.metadata) ===
            'email'
          ) {
            throw new BadRequestException(t('errors.profile.emailInUse'));
          }
          throw error;
        });
      // Codes sent to the old address, and any other pending change, end with it.
      await this.verification.invalidateAll(manager, userId);
      if (previous.email) {
        await this.outbox.add(
          manager,
          emailChangedMessage({
            userId,
            previousEmail: previous.email,
            locale: supportedLocaleOr(locale),
          }),
        );
      }
    });
    this.outbox.notify();

    const user = await this.findProfileOrFail(userId);
    this.logger.info('Email changed', { userId });
    return this.toResponse(user);
  }

  private async findProfileOrFail(userId: string): Promise<User> {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException(
        t('errors.profile.notFound', { args: { id: userId } }),
      );
    }
    return user;
  }

  private toResponse(user: User): ProfileResponseDto {
    return plainToInstance(ProfileResponseDto, user, {
      excludeExtraneousValues: true,
    });
  }
}
