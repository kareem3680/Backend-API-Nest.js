import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PasswordHasher } from '@nestjs/authentication';
import { typeOrmConfig } from '../../config/database.config.js';
import { User } from '../../modules/identity/entities/user.entity.js';
import { Company } from '../../modules/identity/entities/company.entity.js';
import { SuperAdminSeeder } from './super-admin.seeder.js';

// Only what seeding needs: no HTTP server, outbox relay, scheduled jobs or telemetry.
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
      ignoreEnvFile: process.env.NODE_ENV === 'test',
    }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        ...typeOrmConfig(configService),
        migrationsRun: false,
        retryAttempts: 0,
      }),
    }),
    TypeOrmModule.forFeature([User, Company]),
  ],
  providers: [
    // The app passes no password options to AuthenticationModule, so this matches its hasher.
    { provide: PasswordHasher, useFactory: () => new PasswordHasher() },
    SuperAdminSeeder,
  ],
})
export class SeedModule {}
