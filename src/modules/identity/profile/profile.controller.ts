import { Controller, Get, Patch, Body, Req } from '@nestjs/common';
import { ProfileService } from './profile.service.js';
import { UpdateProfileDto } from './dto/update-profile.dto.js';
import { ProfileResponseDto } from './dto/profile-response.dto.js';
import { Can } from '@nestjs/authorization';
import type { Request } from '../../../common/interfaces/request.interface.js';

@Controller('profile')
@Can.Anyone()
export class ProfileController {
  constructor(private profileService: ProfileService) {}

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
}
