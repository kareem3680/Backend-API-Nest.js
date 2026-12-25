import { TypeOrmModuleOptions } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { MIGRATIONS } from '../database/migrations/index.js';

type EnvReader = (key: string) => string | undefined;

// pg lets these URL parameters override the ssl option, verification included.
const URL_TLS_PARAMS = ['ssl', 'sslmode', 'sslrootcert', 'sslcert', 'sslkey'];

// On by default in production. The server certificate is always verified: against DB_SSL_CA
// (PEM, `\n` escapes allowed) when set, otherwise against Node's trusted CAs.
const tlsOptions = (env: EnvReader) => {
  const enabled =
    (env('DB_SSL') ?? String(env('NODE_ENV') === 'production')) === 'true';
  if (!enabled) {
    return false;
  }
  const ca = env('DB_SSL_CA')?.replace(/\\n/g, '\n');
  return { rejectUnauthorized: true, ...(ca ? { ca } : {}) };
};

const rejectUrlTlsParams = (databaseUrl: string): void => {
  const params = new URL(databaseUrl).searchParams;
  const found = URL_TLS_PARAMS.filter((name) => params.has(name));
  if (found.length > 0) {
    throw new Error(
      `DATABASE_URL must not set ${found.join(', ')}: configure TLS with DB_SSL and DB_SSL_CA`,
    );
  }
};

export const postgresConnectionOptions = (env: EnvReader) => {
  const databaseUrl = env('DATABASE_URL');
  if (databaseUrl) {
    rejectUrlTlsParams(databaseUrl);
  }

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
    ssl: tlsOptions(env),
    extra: {
      // Awaited by the pool before a new connection is used.
      onConnect: (client: { query(sql: string): Promise<unknown> }) =>
        client.query(`SET TIME ZONE 'UTC'`),
    },
  };
};

export const typeOrmConfig = (
  configService: ConfigService,
): TypeOrmModuleOptions => ({
  ...postgresConnectionOptions((key) => configService.get<string>(key)),
  autoLoadEntities: true,
});
