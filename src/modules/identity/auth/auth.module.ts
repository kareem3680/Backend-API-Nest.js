import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JwtAuth } from './providers/jwt-auth.provider.js';
import { TypeOrmRefreshTokenStore } from './stores/typeorm-refresh-token.store.js';
import { UsersRepository } from '../users/repository/users.repository.js';
import { User } from '../entities/user.entity.js';
import { RefreshToken } from '../entities/refresh-token.entity.js';
import { RolesGuard } from '../../../common/guards/roles.guard.js';
import './authentication.types.js';

@Module({
  imports: [TypeOrmModule.forFeature([User, RefreshToken])],
  controllers: [AuthController],
  providers: [
    AuthService,
    JwtAuth,
    TypeOrmRefreshTokenStore,
    UsersRepository,
    // Registered here, not in AppModule, so it runs after the authentication guard has set request.user.
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
  exports: [AuthService],
})
export class AuthModule {}
