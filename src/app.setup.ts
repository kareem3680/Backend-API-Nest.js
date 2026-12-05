import { VersioningType } from '@nestjs/common';
import { I18nValidationPipe } from '@nestjs/i18n';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import compression from 'compression';
import { appConfig } from './config/configuration.js';
import { SocketIoAdapter } from './shared/socket/socket-io.adapter.js';

export function configureApp(app: NestExpressApplication): void {
  const config = appConfig(app.get(ConfigService));

  app.set('trust proxy', config.trustProxy);

  app.use(helmet());
  app.use(compression());

  const allowedOrigins = config.allowedOrigins
    .split(',')
    .map((origin) => origin.trim());

  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
  });
  app.useWebSocketAdapter(new SocketIoAdapter(app, allowedOrigins));

  app.enableVersioning({
    type: VersioningType.URI,
    prefix: 'api/v',
    defaultVersion: '1',
  });

  app.useGlobalPipes(
    new I18nValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
    }),
  );
}
