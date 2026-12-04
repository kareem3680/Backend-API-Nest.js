import { TypeOrmModuleOptions } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { MIGRATIONS } from '../database/migrations/index.js';

type EnvReader = (key: string) => string | undefined;

export const postgresConnectionOptions = (env: EnvReader) => {
  const isProduction = env('NODE_ENV') === 'production';
  const databaseUrl = env('DATABASE_URL');

  const connection = databaseUrl
    ? { url: databaseUrl }
    : {
        host: env('DB_HOST') ?? 'localhost',
        port: Number(env('DB_PORT') ?? 5432),
        username: env('DB_USERNAME') ?? 'postgres',
        password: env('DB_PASSWORD') ?? 'postgres',
        database: env('DB_DATABASE') ?? 'Backend',
      };

  return {
    type: 'postgres' as const,
    ...connection,
    synchronize: false,
    migrations: MIGRATIONS,
    migrationsRun: env('DB_MIGRATIONS_RUN') === 'true',
    logging: false,
    ssl: isProduction ? { rejectUnauthorized: false } : false,
  };
};

export const typeOrmConfig = (
  configService: ConfigService,
): TypeOrmModuleOptions => ({
  ...postgresConnectionOptions((key) => configService.get<string>(key)),
  autoLoadEntities: true,
});
