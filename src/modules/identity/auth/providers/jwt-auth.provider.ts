import { Injectable } from '@nestjs/common';
import {
  AuthenticationError,
  AuthenticationRegistry,
  JwtBearerProvider,
  type JwtClaims,
} from '@nestjs/authentication';
import { User } from '../../entities/user.entity.js';
import { UsersRepository } from '../../users/repository/users.repository.js';
import { getSessionError, SIGNED_IN_AT_CLAIM } from '../session-validation.js';

/** Verifies the bearer token and loads the current user, on HTTP requests and socket handshakes alike. */
@Injectable()
export class JwtAuth extends JwtBearerProvider<User> {
  constructor(
    private readonly usersRepository: UsersRepository,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this);
  }

  async validate(claims: JwtClaims): Promise<User | null> {
    if (!claims.sub) {
      return null;
    }

    const user = await this.usersRepository.findWithCompany(claims.sub);
    const signedInAt = claims[SIGNED_IN_AT_CLAIM];
    const sessionError = getSessionError(
      user,
      claims.iat,
      typeof signedInAt === 'number' ? signedInAt : undefined,
    );
    if (sessionError) {
      throw new AuthenticationError(sessionError);
    }

    return user;
  }
}
