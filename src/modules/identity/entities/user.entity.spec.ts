import { PasswordHasher } from '@nestjs/authentication';
import * as bcrypt from 'bcryptjs';
import { User } from './user.entity.js';

describe('User password storage', () => {
  const withPassword = (password?: string): User =>
    Object.assign(new User(), { password });

  it('refuses to store a plaintext password', () => {
    expect(() => withPassword('Passw0rd').assertPasswordHashed()).toThrow(
      /must be hashed/,
    );
  });

  it('accepts scrypt and legacy bcrypt hashes, and an unloaded password', async () => {
    const scrypt = await new PasswordHasher({ logN: 10 }).hash('Passw0rd');
    const legacy = await bcrypt.hash('Passw0rd', 4);

    expect(() => withPassword(scrypt).assertPasswordHashed()).not.toThrow();
    expect(() => withPassword(legacy).assertPasswordHashed()).not.toThrow();
    expect(() => withPassword().assertPasswordHashed()).not.toThrow();
  });
});
