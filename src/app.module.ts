import { join } from 'path';
import { Module, type MiddlewareConsumer, NestModule } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule } from '@nestjs/throttler';
import { APP_GUARD, APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { AuthenticationModule } from '@nestjs/authentication';
import { AuthorizationModule } from '@nestjs/authorization';
import {
  AcceptLanguageLocaleResolver,
  I18nModule,
  JsonI18nLoader,
} from '@nestjs/i18n';
import { jwtConfig } from './config/jwt.config.js';
import { observeOptions } from './config/observe.config.js';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from './i18n/i18n.constants.js';
import { HttpThrottlerGuard } from './common/guards/http-throttler.guard.js';
import { HttpExceptionFilter } from './common/filters/http-exception.filter.js';
import { RejectNulMiddleware } from './common/middleware/reject-nul.middleware.js';
import { TransformInterceptor } from './common/interceptors/transform.interceptor.js';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor.js';
import { DatabaseModule } from './shared/database/database.module.js';
import { ObservabilityModule } from './shared/observability/observability.module.js';
import { OutboxStoreModule } from './shared/outbox/outbox-store.module.js';
import { LockStoreModule } from './shared/locks/lock-store.module.js';
import { CacheModule } from './shared/cache/cache.module.js';
import { RedisThrottlerStorage } from './shared/cache/redis-throttler.storage.js';
import { EmailModule } from './shared/email/email.module.js';
import { SocketModule } from './shared/socket/socket.module.js';
import { PushModule } from './shared/push/push.module.js';
import { IdentityModule } from './modules/identity/identity.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { HealthModule } from './shared/health/health.module.js';
import { appConfig } from './config/configuration.js';
import { validateEnv } from './config/env.validation.js';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { createObserveModule } from '@nestjs/observe';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    // First, so it shuts down last and still reports work that finishes during shutdown.
    ObserveModule.forRootAsync({
      inject: [ConfigService],
      useFactory: observeOptions,
    }),
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
      ignoreEnvFile: process.env.NODE_ENV === 'test',
      // Validated values are served from a snapshot taken at import; e2e tests start apps with other values.
      validate: process.env.NODE_ENV === 'test' ? undefined : validateEnv,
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
    // Accept-Language only: the locale is never stored per user.
    I18nModule.forRoot({
      defaultLocale: DEFAULT_LOCALE,
      supportedLocales: [...SUPPORTED_LOCALES],
      loader: new JsonI18nLoader({ path: join(import.meta.dirname, 'i18n') }),
      resolvers: [new AcceptLanguageLocaleResolver()],
    }),
    ScheduleModule.forRoot(),
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService, RedisThrottlerStorage],
      useFactory: (
        configService: ConfigService,
        storage: RedisThrottlerStorage,
      ) => {
        const config = appConfig(configService);
        return {
          storage,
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
    ObservabilityModule,
    OutboxStoreModule,
    LockStoreModule,
    CacheModule,
    EmailModule,
    SocketModule,
    PushModule,
    IdentityModule,
    NotificationsModule,
    HealthModule,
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
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RejectNulMiddleware).forRoutes('{*splat}');
  }
}
