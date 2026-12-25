import { Controller, Post, Body, Ip, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service.js';
import { LoginDto } from './dto/login.dto.js';
import { RefreshTokenDto } from './dto/refresh-token.dto.js';
import { AuthResponseDto } from './dto/auth-response.dto.js';
import { Public } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { Request } from '../../../common/interfaces/request.interface.js';

@Controller('auth')
export class AuthController {
  constructor(private authService: AuthService) {}

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('log-in')
  async login(
    @Body() loginDto: LoginDto,
    @Ip() ip: string,
  ): Promise<AuthResponseDto> {
    return this.authService.login(loginDto, ip);
  }

  @Public()
  @Post('refresh')
  async refreshToken(
    @Body() refreshTokenDto: RefreshTokenDto,
  ): Promise<{ accessToken: string }> {
    return this.authService.refreshToken(refreshTokenDto.refreshToken);
  }

  @Can.Anyone()
  @Post('log-out')
  async logout(@Req() req: Request): Promise<{ message: string }> {
    return this.authService.logout(req.user!.id);
  }
}
