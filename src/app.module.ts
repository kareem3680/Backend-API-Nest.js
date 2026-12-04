import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule } from '@nestjs/throttler';
import { APP_GUARD, APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { AuthenticationModule } from '@nestjs/authentication';
import { AuthorizationModule } from '@nestjs/authorization';
import { jwtConfig } from './config/jwt.config.js';
import { HttpThrottlerGuard } from './common/guards/http-throttler.guard.js';
import { HttpExceptionFilter } from './common/filters/http-exception.filter.js';
import { TransformInterceptor } from './common/interceptors/transform.interceptor.js';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor.js';
import { DatabaseModule } from './shared/database/database.module.js';
import { OutboxStoreModule } from './shared/outbox/outbox-store.module.js';
import { LockStoreModule } from './shared/locks/lock-store.module.js';
import { CacheModule } from './shared/cache/cache.module.js';
import { EmailModule } from './shared/email/email.module.js';
import { SocketModule } from './shared/socket/socket.module.js';
import { FcmModule } from './shared/fcm/fcm.module.js';
import { IdentityModule } from './modules/identity/identity.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import configuration, { appConfig } from './config/configuration.js';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { createObserveModule } from '@nestjs/observe';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      envFilePath: '.env',
      ignoreEnvFile: process.env.NODE_ENV === 'test',
    }),
    AuthenticationModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const config = jwtConfig(configService);
        return {
          accessToken: { key: config.secret, ttl: config.accessExpiresIn },
          refreshToken: { ttl: config.refreshExpiresIn },
        };
      },
    }),
    AuthorizationModule.forRoot(),
    ScheduleModule.forRoot(),
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const config = appConfig(configService);
        return {
          throttlers: [
            {
              ttl: config.throttleTtl,
              limit: config.throttleLimit,
            },
          ],
        };
      },
    }),
    DatabaseModule,
    OutboxStoreModule,
    LockStoreModule,
    CacheModule,
    EmailModule,
    SocketModule,
    FcmModule,
    IdentityModule,
    NotificationsModule,
    ObserveModule.forRoot({
      appKey: process.env.OBSERVE_APP_KEY ?? 'YOUR_APP_KEY',
      appSecret: process.env.OBSERVE_APP_SECRET ?? 'YOUR_APP_SECRET',
      serviceId: 'api-postgre-sql',
    }),
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: HttpThrottlerGuard,
    },
    {
      provide: APP_FILTER,
      useClass: HttpExceptionFilter,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: TransformInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: LoggingInterceptor,
    },
  ],
})
export class AppModule {}
