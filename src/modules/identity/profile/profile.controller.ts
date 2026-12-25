import { Controller, Get, Patch, Post, Put, Body, Req } from '@nestjs/common';
import { CurrentLocale, t } from '@nestjs/i18n';
import { Throttle } from '@nestjs/throttler';
import { ProfileService } from './profile.service.js';
import { UpdateProfileDto } from './dto/update-profile.dto.js';
import { ProfileResponseDto } from './dto/profile-response.dto.js';
import { RequestEmailChangeDto } from './dto/request-email-change.dto.js';
import { VerifyEmailChangeDto } from './dto/verify-email-change.dto.js';
import { ChangeEmailDto } from './dto/change-email.dto.js';
import { RegisterPushDeviceDto } from './dto/register-push-device.dto.js';
import { AuthService } from '../auth/auth.service.js';
import { Can } from '@nestjs/authorization';
import type { Request } from '../../../common/interfaces/request.interface.js';

@Controller('profile')
@Can.Anyone()
export class ProfileController {
  constructor(
    private profileService: ProfileService,
    private authService: AuthService,
  ) {}

  @Get('me')
  async getMyProfile(@Req() req: Request): Promise<ProfileResponseDto> {
    return this.profileService.getMyProfile(req.user!.id);
  }

  @Patch('me')
  async updateMyProfile(
    @Req() req: Request,
    @Body() updateProfileDto: UpdateProfileDto,
  ): Promise<ProfileResponseDto> {
    return this.profileService.updateMyProfile(req.user!.id, updateProfileDto);
  }

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Put('me/push-device')
  async registerPushDevice(
    @Req() req: Request,
    @Body() { fcmToken }: RegisterPushDeviceDto,
  ): Promise<{ status: string; message: string }> {
    await this.authService.registerDevice(req.user!, fcmToken);
    return {
      status: 'success',
      message: t('messages.profile.pushDeviceRegistered'),
    };
  }

  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post('me/send-email-code')
  async requestEmailChange(
    @Req() req: Request,
    @Body() requestEmailChangeDto: RequestEmailChangeDto,
    @CurrentLocale() locale: string,
  ): Promise<{ status: string; message: string }> {
    await this.profileService.requestEmailChange(
      req.user!.id,
      requestEmailChangeDto.newEmail,
      requestEmailChangeDto.currentPassword,
      locale,
    );
    return {
      status: 'success',
      message: t('messages.profile.emailCodeSent'),
    };
  }

  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post('me/verify-email-code')
  async verifyEmailChange(
    @Req() req: Request,
    @Body() verifyEmailChangeDto: VerifyEmailChangeDto,
  ): Promise<{ status: string; message: string; verificationToken: string }> {
    const verificationToken = await this.profileService.verifyEmailChange(
      req.user!.id,
      verifyEmailChangeDto.code,
    );
    return {
      status: 'success',
      message: t('messages.profile.emailCodeVerified'),
      verificationToken,
    };
  }

  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Put('me/change-email')
  async changeEmail(
    @Req() req: Request,
    @Body() changeEmailDto: ChangeEmailDto,
    @CurrentLocale() locale: string,
  ): Promise<ProfileResponseDto> {
    return this.profileService.changeEmail(
      req.user!.id,
      changeEmailDto.verificationToken,
      locale,
    );
  }
}
