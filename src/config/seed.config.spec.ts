import { ConfigService } from '@nestjs/config';
import { superAdminSeedConfig } from './seed.config.js';

const configFrom = (values: Record<string, string>) =>
  superAdminSeedConfig(new ConfigService(values));

describe('superAdminSeedConfig', () => {
  it('reads the super admin from the environment, with a default name', () => {
    expect(
      configFrom({
        SUPER_ADMIN_EMAIL: 'root@example.com',
        SUPER_ADMIN_PASSWORD: 'Passw0rd',
      }),
    ).toEqual({
      name: 'Super Admin',
      email: 'root@example.com',
      password: 'Passw0rd',
    });
  });

  it('has no default email or password', () => {
    expect(() => configFrom({})).toThrow(
      'Missing or invalid SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD',
    );
  });

  it('refuses a weak password without quoting it', () => {
    let message = '';
    try {
      configFrom({
        SUPER_ADMIN_EMAIL: 'root@example.com',
        SUPER_ADMIN_PASSWORD: 'secretonly',
      });
    } catch (error) {
      message = (error as Error).message;
    }

    expect(message).toContain('SUPER_ADMIN_PASSWORD');
    expect(message).not.toContain('secretonly');
  });

  it.each([
    ['shorter than 8 characters', 'Passw0r'],
    ['longer than 128 characters', `Passw0rd${'x'.repeat(121)}`],
  ])('refuses a password %s', (_, password) => {
    expect(() =>
      configFrom({
        SUPER_ADMIN_EMAIL: 'root@example.com',
        SUPER_ADMIN_PASSWORD: password,
      }),
    ).toThrow('at least 8 characters');
  });

  it('accepts a password of exactly 8 and of 128 characters', () => {
    for (const password of ['Passw0rd', `Passw0rd${'x'.repeat(120)}`]) {
      expect(
        configFrom({
          SUPER_ADMIN_EMAIL: 'root@example.com',
          SUPER_ADMIN_PASSWORD: password,
        }).password,
      ).toBe(password);
    }
  });
});
