import { postgresConnectionOptions } from './database.config.js';

const optionsFor = (vars: Record<string, string>) =>
  postgresConnectionOptions((key) => vars[key]);

describe('postgresConnectionOptions TLS', () => {
  it('verifies the server certificate in production by default', () => {
    expect(optionsFor({ NODE_ENV: 'production' }).ssl).toEqual({
      rejectUnauthorized: true,
    });
  });

  it('trusts the configured CA, with escaped newlines restored', () => {
    const ssl = optionsFor({
      NODE_ENV: 'production',
      DB_SSL_CA:
        '-----BEGIN CERTIFICATE-----\\nabc\\n-----END CERTIFICATE-----',
    }).ssl;

    expect(ssl).toEqual({
      rejectUnauthorized: true,
      ca: '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----',
    });
  });

  it('is off outside production unless DB_SSL turns it on', () => {
    expect(optionsFor({ NODE_ENV: 'development' }).ssl).toBe(false);
    expect(optionsFor({ NODE_ENV: 'development', DB_SSL: 'true' }).ssl).toEqual(
      { rejectUnauthorized: true },
    );
  });

  it('can be turned off explicitly, e.g. for a local database in production mode', () => {
    expect(optionsFor({ NODE_ENV: 'production', DB_SSL: 'false' }).ssl).toBe(
      false,
    );
  });

  it('refuses TLS settings in DATABASE_URL, which would override verification', () => {
    expect(() =>
      optionsFor({
        NODE_ENV: 'production',
        DATABASE_URL:
          'postgres://u:p@db.example.com:5432/app?sslmode=no-verify',
      }),
    ).toThrow('DATABASE_URL must not set sslmode');
  });
});
