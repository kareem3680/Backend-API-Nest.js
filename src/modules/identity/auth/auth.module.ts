import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { PasswordAttempts } from './password-attempts.service.js';
import { JwtAuth } from './providers/jwt-auth.provider.js';
import { TypeOrmRefreshTokenStore } from './stores/typeorm-refresh-token.store.js';
import { UsersRepository } from '../users/repository/users.repository.js';
import { User } from '../entities/user.entity.js';
import { RefreshToken } from '../entities/refresh-token.entity.js';
import { UserFcmToken } from '../entities/user-fcm-token.entity.js';
import './authentication.types.js';

@Module({
  imports: [TypeOrmModule.forFeature([User, UserFcmToken, RefreshToken])],
  controllers: [AuthController],
  providers: [
    AuthService,
    PasswordAttempts,
    JwtAuth,
    TypeOrmRefreshTokenStore,
    UsersRepository,
  ],
  exports: [AuthService],
})
export class AuthModule {}
