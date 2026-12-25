import './config/load-env.js';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule, ObserveInstrument } from './app.module.js';
import { appConfig } from './config/configuration.js';
import { checkTimeZone } from './config/time-zone.js';
import { LoggerService } from './common/utils/logger.util.js';
import { IsoConsoleLogger } from './common/utils/iso-console-logger.util.js';
import { configureApp } from './app.setup.js';

const logger = new LoggerService('Bootstrap');
const CRASH_SHUTDOWN_TIMEOUT_MS = 5000;
// Longer than a load balancer's idle timeout (60 s on AWS ALB), so it never reuses a connection Node has closed.
const KEEP_ALIVE_TIMEOUT_MS = 65_000;

let app: NestExpressApplication | undefined;
let crashing = false;

async function bootstrap(): Promise<void> {
  const isProduction = process.env.NODE_ENV === 'production';
  checkTimeZone(logger);

  app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: new IsoConsoleLogger({
      json: isProduction,
      logLevels: isProduction
        ? ['fatal', 'error', 'warn', 'log']
        : ['fatal', 'error', 'warn', 'log', 'debug', 'verbose'],
    }),
    instrument: ObserveInstrument,
  });

  const config = appConfig(app.get(ConfigService));
  configureApp(app);

  app.enableShutdownHooks();

  await app.listen(config.port);
  const server = app.getHttpServer();
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
  server.headersTimeout = KEEP_ALIVE_TIMEOUT_MS + 1000;
  logger.info(`Environment: ${config.nodeEnv}`);
  logger.info(`Server running on port ${config.port}`);
}

// Closes the app (connections, outbox relay, Observe's final flush) before exiting; a hung close is cut off.
function exitAfterCrash(kind: string, reason: unknown): void {
  const error = reason instanceof Error ? reason : new Error(String(reason));
  logger.error(`${kind}: ${error.message}`, { stack: error.stack });
  if (crashing) {
    return;
  }
  crashing = true;

  setTimeout(() => process.exit(1), CRASH_SHUTDOWN_TIMEOUT_MS).unref();
  (app ? app.close() : Promise.resolve())
    .catch((closeError: Error) =>
      logger.error(`Shutdown after crash failed: ${closeError.message}`),
    )
    .finally(() => process.exit(1));
}

process.on('unhandledRejection', (reason: unknown) =>
  exitAfterCrash('Unhandled Rejection', reason),
);

process.on('uncaughtException', (error: Error) =>
  exitAfterCrash('Uncaught Exception', error),
);

bootstrap().catch((error: Error) => exitAfterCrash('Bootstrap failed', error));
