import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { PasswordHasher } from '@nestjs/authentication';
import { AppModule } from './app.module.js';
import { DataSource } from 'typeorm';
import { User } from './modules/identity/entities/user.entity.js';
import { seedConfig } from './config/seed.config.js';
import { LoggerService } from './common/utils/logger.util.js';

const logger = new LoggerService('Seed');

async function seed(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule);
  const configService = app.get(ConfigService);
  const dataSource = app.get(DataSource);
  const config = seedConfig(configService);

  const userRepository = dataSource.getRepository(User);

  const existingSuperAdmin = await userRepository.findOne({
    where: { role: 'super-admin' },
  });

  if (!existingSuperAdmin) {
    const superAdmin = userRepository.create({
      name: config.superAdminName,
      email: config.superAdminEmail,
      password: await app.get(PasswordHasher).hash(config.superAdminPassword),
      role: 'super-admin',
      active: true,
    });

    await userRepository.save(superAdmin);
    logger.info('Super Admin created', { userId: superAdmin.id });
  } else {
    logger.info('Super Admin already exists');
  }

  await app.close();
}

seed().catch((error: Error) => {
  logger.error(`Seed failed: ${error.message}`, { stack: error.stack });
  process.exit(1);
});
