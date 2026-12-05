import { NestFactory } from '@nestjs/core';
import { SeedModule } from './database/seeds/seed.module.js';
import { SuperAdminSeeder } from './database/seeds/super-admin.seeder.js';
import { LoggerService } from './common/utils/logger.util.js';

const logger = new LoggerService('Seed');

async function seed(): Promise<void> {
  const app = await NestFactory.createApplicationContext(SeedModule, {
    logger: ['error', 'warn'],
  });
  try {
    const { status, userId } = await app.get(SuperAdminSeeder).run();
    logger.info(
      status === 'created'
        ? 'Super admin created'
        : 'Super admin already exists, left unchanged',
      { userId },
    );
  } finally {
    await app.close();
  }
}

seed().catch((error: Error) => {
  logger.error(`Seed failed: ${error.message}`, { stack: error.stack });
  process.exitCode = 1;
});
