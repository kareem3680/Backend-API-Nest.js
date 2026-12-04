/* eslint-disable @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access */
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy, ExtractJwt } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { plainToInstance } from 'class-transformer';
import { UsersRepository } from '../../users/repository/users.repository.js';
import { JwtPayload } from '../../../../common/interfaces/jwt-payload.interface.js';
import { JwtUserResponseDto } from '../dto/jwt-user-response.dto.js';
import { jwtConfig } from '../../../../config/jwt.config.js';
import { getSessionError } from '../session-validation.js';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    private configService: ConfigService,
    private usersRepository: UsersRepository,
  ) {
    const config = jwtConfig(configService);
    const secretOrKey = config.secret;
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey,
    });
  }

  async validate(payload: JwtPayload): Promise<JwtUserResponseDto> {
    const user =
      payload.type === 'access'
        ? await this.usersRepository.findWithCompany(payload.userId)
        : null;

    const sessionError = getSessionError(payload, user);
    if (sessionError || !user) {
      throw new UnauthorizedException(sessionError);
    }

    return plainToInstance(JwtUserResponseDto, user, {
      excludeExtraneousValues: true,
    });
  }
}
