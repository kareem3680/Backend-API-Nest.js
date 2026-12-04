import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule, ObserveInstrument } from './app.module.js';
import { appConfig } from './config/configuration.js';
import { LoggerService } from './common/utils/logger.util.js';
import { configureApp } from './app.setup.js';

const logger = new LoggerService('Bootstrap');

async function bootstrap(): Promise<void> {
  const isProduction = process.env.NODE_ENV === 'production';

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: isProduction
      ? ['error', 'warn', 'log']
      : ['error', 'warn', 'log', 'debug', 'verbose'],
    instrument: ObserveInstrument,
  });

  const config = appConfig(app.get(ConfigService));
  configureApp(app);

  app.enableShutdownHooks();

  await app.listen(config.port);
  logger.info(`Environment: ${config.nodeEnv}`);
  logger.info(`Server running on port ${config.port}`);
}

process.on('unhandledRejection', (reason: unknown) => {
  logger.error(
    `Unhandled Rejection: ${reason instanceof Error ? reason.message : String(reason)}`,
  );
  process.exit(1);
});

process.on('uncaughtException', (error: Error) => {
  logger.error(`Uncaught Exception: ${error.message}`, { stack: error.stack });
  process.exit(1);
});

bootstrap().catch((error: Error) => {
  logger.error(`Bootstrap failed: ${error.message}`, { stack: error.stack });
  process.exit(1);
});
