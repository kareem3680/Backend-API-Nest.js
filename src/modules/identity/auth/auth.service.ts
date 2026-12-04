import {
  Injectable,
  UnauthorizedException,
  ConflictException,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import {
  AuthenticationError,
  PasswordHasher,
  TokenService,
} from '@nestjs/authentication';
import * as bcrypt from 'bcryptjs';
import { SignupDto } from './dto/signup.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { AuthResponseDto } from './dto/auth-response.dto.js';
import { UserResponseDto } from '../users/dto/user-response.dto.js';
import { UsersRepository } from '../users/repository/users.repository.js';
import { EmailService } from '../../../shared/email/email.service.js';
import { SocketGateway } from '../../../shared/socket/socket.gateway.js';
import { LoggerService } from '../../../common/utils/logger.util.js';
import { User } from '../entities/user.entity.js';
import { isLegacyBcryptHash } from '../../../common/utils/password-hash.util.js';
import {
  SESSION_ERRORS,
  getSessionError,
  isCompanySuspended,
} from './session-validation.js';

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

@Injectable()
export class AuthService {
  private readonly logger = new LoggerService('auth');

  constructor(
    private usersRepository: UsersRepository,
    private tokenService: TokenService,
    private emailService: EmailService,
    private socketGateway: SocketGateway,
    private passwordHasher: PasswordHasher,
  ) {}

  async validateUser(email: string, password: string): Promise<User | null> {
    const user = await this.usersRepository.findByEmailWithPassword(email);

    const isPasswordValid = await this.verifyPassword(user, password);
    if (!user || !isPasswordValid) {
      return null;
    }

    if (!user.active) {
      throw new UnauthorizedException(SESSION_ERRORS.DEACTIVATED);
    }

    if (isCompanySuspended(user)) {
      throw new UnauthorizedException(SESSION_ERRORS.COMPANY_SUSPENDED);
    }

    return user;
  }

  /**
   * Checks a password in the same time whether or not the user exists, and
   * replaces a legacy bcrypt or outdated scrypt hash once the password is known.
   */
  async verifyPassword(user: User | null, password: string): Promise<boolean> {
    const stored = user?.password;

    if (!user || !stored || !isLegacyBcryptHash(stored)) {
      const valid = await this.passwordHasher.verify(password, stored);
      if (valid && user && this.passwordHasher.needsRehash(stored!)) {
        await this.storePasswordHash(user, password, stored!);
      }
      return valid;
    }

    // bcrypt at cost 8 is far cheaper than scrypt: the dummy check keeps the timing of an unknown email.
    const [valid] = await Promise.all([
      bcrypt.compare(password, stored),
      this.passwordHasher.verify(password, undefined),
    ]);
    if (valid) {
      await this.storePasswordHash(user, password, stored);
    }
    return valid;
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
      password: await this.passwordHasher.hash(signupDto.password),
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
        validatedUser.id,
        loginDto.fcmToken,
      );
    }

    const user = await this.usersRepository.findOne(validatedUser.id);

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

  /** Rotates the refresh token; a spent token is a 401 and ends its whole sign-in. */
  async refreshToken(token: string): Promise<IssuedTokens> {
    return this.tokenService.refresh(token, {
      claims: async (claims, userId) => {
        const sessionError = getSessionError(
          await this.usersRepository.findWithCompany(userId),
        );
        if (sessionError) {
          throw new AuthenticationError(sessionError);
        }
        return claims;
      },
    });
  }

  async logout(userId: string): Promise<{ message: string }> {
    const user = await this.usersRepository.findOne(userId);

    if (user) {
      user.fcmTokens = [];
      await this.usersRepository.update(user.id, { fcmTokens: [] });
    }

    await this.tokenService.revokeAll(userId);
    this.socketGateway.disconnectUser(userId);

    this.logger.info('User logged out successfully', { userId });

    return { message: 'Logged out successfully' };
  }

  private async storePasswordHash(
    user: User,
    password: string,
    verifiedHash: string,
  ): Promise<void> {
    const hash = await this.passwordHasher.hash(password);
    // Only replaces the hash just verified: a password changed meanwhile must not be reverted.
    const result = await this.usersRepository
      .getRepository()
      .update({ id: user.id, password: verifiedHash }, { password: hash });
    if (result.affected === 1) {
      user.password = hash;
    }
  }

  issueTokens(user: User): Promise<IssuedTokens> {
    return this.tokenService.issue(user.id, { method: 'password' });
  }

  /** Ends every existing sign-in of the user, then signs them in again. */
  async reissueTokens(user: User): Promise<IssuedTokens> {
    await this.tokenService.revokeAll(user.id);
    return this.issueTokens(user);
  }
}
