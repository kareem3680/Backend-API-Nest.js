import { ConfigService } from '@nestjs/config';
import { appConfig, parseTrustProxy } from './configuration.js';

describe('parseTrustProxy', () => {
  it('trusts one proxy by default', () => {
    expect(parseTrustProxy(undefined)).toBe(1);
  });

  it('reads a hop count, a list of addresses or false', () => {
    expect(parseTrustProxy('2')).toBe(2);
    expect(parseTrustProxy('10.0.0.0/8, loopback')).toBe(
      '10.0.0.0/8, loopback',
    );
    expect(parseTrustProxy('false')).toBe(false);
  });

  it('refuses true, which would trust a client-sent X-Forwarded-For', () => {
    expect(() => parseTrustProxy('true')).toThrow('TRUST_PROXY=true');
  });
});

describe('appConfig allowed origins', () => {
  // A stub, so variables of the machine running the tests never leak in.
  const originsFor = (values: Record<string, string | undefined>) =>
    appConfig({
      get: (key: string, fallback?: unknown) => values[key] ?? fallback,
    } as unknown as ConfigService).allowedOrigins;
  const LOCALHOST = [
    'http://localhost:3000',
    'http://localhost:4200',
    'http://localhost:5173',
  ];

  it('reads the comma-separated origins, trimmed', () => {
    expect(
      originsFor({
        NODE_ENV: 'production',
        ALLOWED_ORIGINS: ' https://app.example.com , https://admin.example.com',
      }),
    ).toEqual(['https://app.example.com', 'https://admin.example.com']);
  });

  it.each(['development', 'test'])(
    'defaults to the localhost origins when NODE_ENV=%s',
    (nodeEnv) => {
      expect(originsFor({ NODE_ENV: nodeEnv })).toEqual(LOCALHOST);
      expect(originsFor({ NODE_ENV: nodeEnv, ALLOWED_ORIGINS: ' ' })).toEqual(
        LOCALHOST,
      );
    },
  );

  it.each([
    ['production', 'production'],
    ['staging', 'staging'],
    ['unset', undefined],
  ])('refuses to start without origins when NODE_ENV is %s', (_, nodeEnv) => {
    expect(() => originsFor({ NODE_ENV: nodeEnv })).toThrow(
      /ALLOWED_ORIGINS must be set/,
    );
    expect(() =>
      originsFor({ NODE_ENV: nodeEnv, ALLOWED_ORIGINS: '' }),
    ).toThrow(/ALLOWED_ORIGINS must be set/);
  });

  it.each(['*', 'https://app.example.com,*', ' * '])(
    'refuses a wildcard, since credentials are allowed: %s',
    (value) => {
      expect(() =>
        originsFor({ NODE_ENV: 'development', ALLOWED_ORIGINS: value }),
      ).toThrow(/ALLOWED_ORIGINS cannot contain "\*"/);
    },
  );

  it('refuses an empty entry', () => {
    expect(() =>
      originsFor({
        NODE_ENV: 'production',
        ALLOWED_ORIGINS: 'https://app.example.com,,',
      }),
    ).toThrow(/ALLOWED_ORIGINS has an empty entry/);
  });
});
