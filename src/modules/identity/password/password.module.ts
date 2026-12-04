import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import {
  PasswordController,
  UpdatePasswordController,
} from './password.controller.js';
import { PasswordService } from './password.service.js';
import { User } from '../entities/user.entity.js';
import { jwtConfig } from '../../../config/jwt.config.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([User]),
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const config = jwtConfig(configService);
        return {
          secret: config.secret,
        };
      },
    }),
  ],
  controllers: [PasswordController, UpdatePasswordController],
  providers: [PasswordService],
})
export class PasswordModule {}
