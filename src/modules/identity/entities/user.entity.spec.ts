import { PasswordHasher } from '@nestjs/authentication';
import { User } from './user.entity.js';

describe('User password storage', () => {
  const withPassword = (password?: string): User =>
    Object.assign(new User(), { password });

  it('refuses to store a plaintext password', () => {
    expect(() => withPassword('Passw0rd').assertPasswordHashed()).toThrow(
      /must be hashed/,
    );
  });

  it('accepts a scrypt hash and an unloaded password', async () => {
    const scrypt = await new PasswordHasher({ logN: 10 }).hash('Passw0rd');

    expect(() => withPassword(scrypt).assertPasswordHashed()).not.toThrow();
    expect(() => withPassword().assertPasswordHashed()).not.toThrow();
  });

  it('refuses a bcrypt hash, which is no longer verified', () => {
    // bcrypt('Passw0rd', 8)
    const bcrypt =
      '$2b$08$PO0j2J.W1BCf/eX9ZP4HleRHJ/meOLvUx8Wt3GSYlryP7riEzmvDm';

    expect(() => withPassword(bcrypt).assertPasswordHashed()).toThrow(
      /must be hashed/,
    );
  });
});
