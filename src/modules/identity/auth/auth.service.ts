import {
  Injectable,
  UnauthorizedException,
  ConflictException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { plainToInstance } from 'class-transformer';
import ms from 'ms';
import { SignupDto } from './dto/signup.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { AuthResponseDto } from './dto/auth-response.dto.js';
import { UserResponseDto } from '../users/dto/user-response.dto.js';
import { UsersRepository } from '../users/repository/users.repository.js';
import { EmailService } from '../../../shared/email/email.service.js';
import { SocketGateway } from '../../../shared/socket/socket.gateway.js';
import { LoggerService } from '../../../common/utils/logger.util.js';
import { sha256Hex } from '../../../common/utils/token-hash.util.js';
import {
  JwtPayload,
  JwtTokenType,
} from '../../../common/interfaces/jwt-payload.interface.js';
import { User } from '../entities/user.entity.js';
import { jwtConfig } from '../../../config/jwt.config.js';
import { SESSION_ERRORS, isCompanySuspended } from './session-validation.js';

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
}

@Injectable()
export class AuthService {
  private readonly logger = new LoggerService('auth');

  constructor(
    private usersRepository: UsersRepository,
    private jwtService: JwtService,
    private emailService: EmailService,
    private configService: ConfigService,
    private socketGateway: SocketGateway,
  ) {}

  async validateUser(
    email: string,
    password: string,
  ): Promise<{ _id: string; role: string; companyId?: string | null } | null> {
    const user = await this.usersRepository.findByEmailWithPassword(email);

    if (!user) {
      return null;
    }

    const isPasswordValid = await user.comparePassword(password);
    if (!isPasswordValid) {
      return null;
    }

    if (!user.active) {
      throw new UnauthorizedException(SESSION_ERRORS.DEACTIVATED);
    }

    if (isCompanySuspended(user)) {
      throw new UnauthorizedException(SESSION_ERRORS.COMPANY_SUSPENDED);
    }

    return {
      _id: user.id,
      role: user.role,
      companyId: user.companyId,
    };
  }

  async signup(signupDto: SignupDto): Promise<AuthResponseDto> {
    if (signupDto.password !== signupDto.passwordConfirmation) {
      throw new ConflictException(
        'Password confirmation does not match password',
      );
    }

    const existingUser = await this.usersRepository.findByEmail(
      signupDto.email,
    );
    if (existingUser) {
      throw new ConflictException('Email already in use');
    }

    const { ...userData } = signupDto;
    const user = await this.usersRepository.createUserWithJobId({
      ...userData,
      role: 'user',
    });

    const tokens = await this.issueTokens(user);

    this.emailService
      .sendEmail({
        email: user.email!,
        subject: 'Welcome to Backend API!',
        message:
          'Your account has been successfully created!\nThank you for joining us.',
      })
      .catch((err: Error) =>
        this.logger.error('Email sending failed', { error: err.message }),
      );

    this.logger.info('User registered successfully', { userId: user.id });

    const response = new AuthResponseDto();
    response.user = plainToInstance(UserResponseDto, user, {
      excludeExtraneousValues: true,
    });
    response.accessToken = tokens.accessToken;
    response.refreshToken = tokens.refreshToken;

    return response;
  }

  async login(loginDto: LoginDto): Promise<AuthResponseDto> {
    const validatedUser = await this.validateUser(
      loginDto.email,
      loginDto.password,
    );

    if (!validatedUser) {
      throw new UnauthorizedException('Invalid credentials');
    }

    if (loginDto.fcmToken) {
      await this.usersRepository.assignFcmToken(
        validatedUser._id,
        loginDto.fcmToken,
      );
    }

    const user = await this.usersRepository.findOne(validatedUser._id);

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    const tokens = await this.issueTokens(user);

    this.logger.info('User logged in successfully', {
      userId: user.id,
      fcmTokenProvided: Boolean(loginDto.fcmToken),
      fcmTokensCount: user.fcmTokens.length,
    });

    const response = new AuthResponseDto();
    response.user = plainToInstance(UserResponseDto, user, {
      excludeExtraneousValues: true,
    });
    response.accessToken = tokens.accessToken;
    response.refreshToken = tokens.refreshToken;

    return response;
  }

  async refreshToken(token: string): Promise<{ accessToken: string }> {
    if (!token) {
      throw new UnauthorizedException('Refresh token required');
    }

    let decoded: JwtPayload;
    try {
      decoded = this.jwtService.verify<JwtPayload>(token);
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (decoded.type !== 'refresh') {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const user = await this.usersRepository.findWithCompany(decoded.userId);
    if (!user || !user.active || isCompanySuspended(user)) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const notExpired =
      user.refreshTokenExpires !== null &&
      user.refreshTokenExpires.getTime() > Date.now();
    const isValid = notExpired && (await user.compareRefreshToken(token));
    if (!isValid) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    return { accessToken: this.signToken(user, 'access') };
  }

  async logout(userId: string): Promise<{ message: string }> {
    const user = await this.usersRepository.findOne(userId);

    if (user) {
      user.fcmTokens = [];
      await this.usersRepository.update(user.id, { fcmTokens: [] });
    }

    await this.usersRepository.updateRefreshToken(userId, null, null);
    this.socketGateway.disconnectUser(userId);

    this.logger.info('User logged out successfully', { userId });

    return { message: 'Logged out successfully' };
  }

  async issueTokens(user: User): Promise<IssuedTokens> {
    const config = jwtConfig(this.configService);
    const accessToken = this.signToken(user, 'access');
    const refreshToken = this.signToken(user, 'refresh');

    await this.usersRepository.updateRefreshToken(
      user.id,
      sha256Hex(refreshToken),
      new Date(Date.now() + ms(config.refreshExpiresIn as ms.StringValue)),
    );

    return { accessToken, refreshToken };
  }

  private signToken(user: User, type: JwtTokenType): string {
    const config = jwtConfig(this.configService);
    const expiresIn =
      type === 'access' ? config.accessExpiresIn : config.refreshExpiresIn;
    const payload: JwtPayload = {
      userId: user.id,
      companyId: user.companyId,
      role: user.role,
      type,
    };

    return this.jwtService.sign(payload, {
      expiresIn: Math.floor(ms(expiresIn as ms.StringValue) / 1000),
    });
  }
}
