import './config/load-env.js';
import { NestFactory } from '@nestjs/core';
import { SeedModule } from './database/seeds/seed.module.js';
import { SuperAdminSeeder } from './database/seeds/super-admin.seeder.js';
import { checkTimeZone } from './config/time-zone.js';
import { IsoConsoleLogger } from './common/utils/iso-console-logger.util.js';
import { LoggerService } from './common/utils/logger.util.js';

const logger = new LoggerService('Seed');

const SEED_MESSAGES = {
  created: 'Super admin created',
  exists: 'Super admin already exists, left unchanged',
  reactivated: 'Super admin reactivated; its earlier sign-ins are revoked',
} as const;

async function seed(): Promise<void> {
  checkTimeZone(logger);
  const app = await NestFactory.createApplicationContext(SeedModule, {
    logger: new IsoConsoleLogger({ logLevels: ['error', 'warn'] }),
  });
  try {
    const { status, userId } = await app.get(SuperAdminSeeder).run({
      reactivate: process.argv.includes('--reactivate'),
    });
    if (status === 'inactive') {
      logger.warn(
        'Super admin exists but is deactivated, left unchanged: run the seed with --reactivate to restore it',
        { userId },
      );
      return;
    }
    logger.info(SEED_MESSAGES[status], { userId });
  } finally {
    await app.close();
  }
}

seed().catch((error: Error) => {
  logger.error(`Seed failed: ${error.message}`, { stack: error.stack });
  process.exitCode = 1;
});
