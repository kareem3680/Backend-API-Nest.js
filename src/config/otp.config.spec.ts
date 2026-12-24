import { ConfigService } from '@nestjs/config';
import { otpHmacSecret } from './otp.config.js';

const KEY = 'an-otp-key-that-is-longer-than-32-bytes';
// A stub, so variables of the machine running the tests never leak in.
const configWith = (values: Record<string, string | undefined>) =>
  ({ get: (key: string) => values[key] }) as unknown as ConfigService;

describe('otpHmacSecret', () => {
  it('serves a secret of at least 32 bytes that differs from the JWT secret', () => {
    expect(
      otpHmacSecret(
        configWith({ OTP_HMAC_SECRET: KEY, JWT_SECRET: 'x'.repeat(40) }),
      ),
    ).toBe(KEY);
  });

  it('measures the secret in bytes, not characters', () => {
    expect(otpHmacSecret(configWith({ OTP_HMAC_SECRET: 'k'.repeat(32) }))).toBe(
      'k'.repeat(32),
    );
    // 16 two-byte characters are 32 bytes; 15 of them and one ASCII character are 31.
    expect(otpHmacSecret(configWith({ OTP_HMAC_SECRET: 'é'.repeat(16) }))).toBe(
      'é'.repeat(16),
    );
    expect(() =>
      otpHmacSecret(configWith({ OTP_HMAC_SECRET: 'é'.repeat(15) + 'k' })),
    ).toThrow('OTP_HMAC_SECRET must be at least 32 bytes');
  });

  it.each([
    ['missing', {}, 'OTP_HMAC_SECRET must be set'],
    ['empty', { OTP_HMAC_SECRET: '' }, 'OTP_HMAC_SECRET must be set'],
    [
      'shorter than 32 bytes',
      { OTP_HMAC_SECRET: 'k'.repeat(31) },
      'OTP_HMAC_SECRET must be at least 32 bytes',
    ],
    [
      'the JWT secret',
      { OTP_HMAC_SECRET: KEY, JWT_SECRET: KEY },
      'OTP_HMAC_SECRET must differ from JWT_SECRET',
    ],
  ])(
    'refuses a secret that is %s, without quoting it',
    (_, values, message) => {
      const read = () => otpHmacSecret(configWith(values));

      expect(read).toThrow(message);
      expect(read).not.toThrow(KEY);
    },
  );
});
