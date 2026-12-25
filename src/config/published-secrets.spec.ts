import { ConfigService } from '@nestjs/config';
import { jwtConfig } from './jwt.config.js';
import { otpHmacSecret } from './otp.config.js';
import { superAdminSeedConfig } from './seed.config.js';

const configWith = (values: Record<string, string | undefined>) =>
  ({
    get: (key: string, fallback?: string) => values[key] ?? fallback,
  }) as unknown as ConfigService;

const PUBLISHED_SECRETS = [
  'your-super-secret-jwt-key',
  'replace-with-a-random-secret-of-at-least-32-bytes',
  'replace-with-another-random-secret-of-at-least-32-bytes',
  'your_jwt_secret_key_here',
  'your_otp_hmac_secret_here',
];
const PUBLISHED_PASSWORDS = [
  'Admin@123456',
  'Super@123456',
  'your-password-with-at-least-5-characters-and-a-letter-and-a-number',
  'your-password-with-at-least-8-characters-and-a-letter-and-a-number',
];

describe('published example secrets', () => {
  it.each(PUBLISHED_SECRETS)('refuses "%s" as JWT_SECRET', (secret) => {
    expect(() => jwtConfig(configWith({ JWT_SECRET: secret }))).toThrow(
      'JWT_SECRET is a published example value',
    );
  });

  it.each(PUBLISHED_SECRETS.filter((secret) => secret.length >= 32))(
    'refuses "%s" as OTP_HMAC_SECRET',
    (secret) => {
      expect(() =>
        otpHmacSecret(
          configWith({ OTP_HMAC_SECRET: secret, JWT_SECRET: 'j'.repeat(40) }),
        ),
      ).toThrow('OTP_HMAC_SECRET is a published example value');
    },
  );

  it('accepts generated secrets', () => {
    const otp = 'o'.repeat(44);
    expect(jwtConfig(configWith({ JWT_SECRET: 'j'.repeat(44) })).secret).toBe(
      'j'.repeat(44),
    );
    expect(
      otpHmacSecret(configWith({ OTP_HMAC_SECRET: otp, JWT_SECRET: 'j' })),
    ).toBe(otp);
  });

  it('never quotes the refused value', () => {
    expect(() =>
      jwtConfig(configWith({ JWT_SECRET: PUBLISHED_SECRETS[1] })),
    ).toThrow(
      expect.objectContaining({
        message: expect.not.stringContaining(PUBLISHED_SECRETS[1]) as string,
      }),
    );
  });

  describe('seed admin password', () => {
    const seed = (password: string, nodeEnv?: string) =>
      superAdminSeedConfig(
        configWith({
          NODE_ENV: nodeEnv,
          SUPER_ADMIN_EMAIL: 'root@example.com',
          SUPER_ADMIN_PASSWORD: password,
        }),
      );

    it.each(PUBLISHED_PASSWORDS)('refuses "%s" in production', (password) => {
      expect(() => seed(password, 'production')).toThrow(
        'SUPER_ADMIN_PASSWORD is a published example value',
      );
    });

    it('accepts a published password outside production, and an own one in production', () => {
      expect(seed(PUBLISHED_PASSWORDS[3], 'development').password).toBe(
        PUBLISHED_PASSWORDS[3],
      );
      expect(seed('My-own-Passw0rd', 'production').password).toBe(
        'My-own-Passw0rd',
      );
    });
  });
});
