import { Injectable, UnauthorizedException } from '@nestjs/common';
import { t } from '@nestjs/i18n';
import { plainToInstance } from 'class-transformer';
import { DataSource } from 'typeorm';
import {
  AuthenticationError,
  PasswordHasher,
  TokenService,
} from '@nestjs/authentication';
import { LoginDto } from './dto/login.dto.js';
import { AuthResponseDto } from './dto/auth-response.dto.js';
import { UserResponseDto } from '../users/dto/user-response.dto.js';
import { UsersRepository } from '../users/repository/users.repository.js';
import { SocketGateway } from '../../../shared/socket/socket.gateway.js';
import { LoggerService } from '../../../common/utils/logger.util.js';
import { User } from '../entities/user.entity.js';
import { UserFcmToken } from '../entities/user-fcm-token.entity.js';
import { endSessions } from './end-sessions.js';
import {
  PasswordAttempts,
  currentPasswordAttemptsKey,
  logInAttemptsKey,
} from './password-attempts.service.js';
import {
  PASSWORD_VERSION_CLAIM,
  SESSION_ERRORS,
  SESSION_VERSION_CLAIM,
  SIGNED_IN_AT_CLAIM,
  getTokenSessionError,
  isCompanySuspended,
  passwordVersionOf,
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
    private socketGateway: SocketGateway,
    private passwordHasher: PasswordHasher,
    private dataSource: DataSource,
    private passwordAttempts: PasswordAttempts,
  ) {}

  async validateUser(
    email: string,
    password: string,
    ip: string,
  ): Promise<User | null> {
    const user = await this.usersRepository.findByEmailWithPassword(email);
    const isPasswordValid = await this.passwordAttempts.guard(
      logInAttemptsKey(email, ip),
      () => this.verifyPassword(user, password),
    );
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

  /** Checks the password a signed-in user confirms a change with, limiting guesses per user. */
  async verifyCurrentPassword(user: User, password: string): Promise<boolean> {
    return this.passwordAttempts.guard(
      currentPasswordAttemptsKey(user.id),
      () => this.verifyPassword(user, password),
    );
  }

  /**
   * Checks a password in the same time whether or not the user exists, and
   * replaces an outdated hash once the password is known.
   */
  private async verifyPassword(
    user: User | null,
    password: string,
  ): Promise<boolean> {
    const stored = user?.password;
    const valid = await this.passwordHasher.verify(password, stored);
    if (valid && user && this.passwordHasher.needsRehash(stored!)) {
      await this.storePasswordHash(user, password, stored!);
    }
    return valid;
  }

  async login(loginDto: LoginDto, ip: string): Promise<AuthResponseDto> {
    const validatedUser = await this.validateUser(
      loginDto.email,
      loginDto.password,
      ip,
    );

    if (!validatedUser) {
      throw new UnauthorizedException(t('errors.auth.invalidCredentials'));
    }

    if (loginDto.fcmToken) {
      const registered = await this.usersRepository.assignFcmToken(
        validatedUser,
        loginDto.fcmToken,
      );
      if (!registered) {
        this.logger.warn('Device not registered: the session ended meanwhile', {
          userId: validatedUser.id,
        });
      }
    }

    const user = await this.usersRepository.findOne(validatedUser.id);

    if (!user) {
      throw new UnauthorizedException(t('errors.auth.userNotFound'));
    }

    // The user whose password was verified: a re-read could already hold a newer password.
    const tokens = await this.issueTokens(validatedUser);

    this.logger.info('User logged in successfully', {
      userId: user.id,
      fcmTokenProvided: Boolean(loginDto.fcmToken),
    });

    const response = new AuthResponseDto();
    response.user = plainToInstance(UserResponseDto, user, {
      excludeExtraneousValues: true,
    });
    response.accessToken = tokens.accessToken;
    response.refreshToken = tokens.refreshToken;

    return response;
  }

  /** Adds a push device to the session's account; refused once the session has ended. */
  async registerDevice(session: User, fcmToken: string): Promise<void> {
    if (!(await this.usersRepository.assignFcmToken(session, fcmToken))) {
      throw new UnauthorizedException(SESSION_ERRORS.ENDED);
    }
    this.logger.info('Push device registered', { userId: session.id });
  }

  /** Rotates the refresh token; a spent token is a 401 and ends its whole sign-in. */
  async refreshToken(token: string): Promise<IssuedTokens> {
    return this.tokenService.refresh(token, {
      claims: async (claims, userId) => {
        // The family keeps its sign-in time and password version, so a sign-in older than a
        // password change is refused here too, not only through the change's revocation.
        const sessionError = getTokenSessionError(
          await this.usersRepository.findWithCompany(userId),
          { ...claims, iat: undefined },
        );
        if (sessionError) {
          throw new AuthenticationError(sessionError);
        }
        return claims;
      },
    });
  }

  async logout(userId: string): Promise<{ message: string }> {
    const version = await this.dataSource.transaction(async (manager) => {
      const versions = await endSessions(manager, [userId]);
      await manager.delete(UserFcmToken, { userId });
      return versions.get(userId);
    });
    if (version !== undefined) {
      this.socketGateway.disconnectSessions(userId, version - 1);
    }

    this.logger.info('User logged out successfully', { userId });

    return { message: t('messages.auth.loggedOut') };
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

  /**
   * `user.changedPasswordAt` and `user.sessionVersion` must be the ones read with the password
   * this sign-in verified, or written by the password change it follows.
   */
  issueTokens(user: User): Promise<IssuedTokens> {
    return this.tokenService.issue(user.id, {
      method: 'password',
      claims: {
        [SIGNED_IN_AT_CLAIM]: Date.now(),
        [PASSWORD_VERSION_CLAIM]: passwordVersionOf(user),
        [SESSION_VERSION_CLAIM]: user.sessionVersion,
      },
    });
  }
}
