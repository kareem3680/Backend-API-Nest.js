import { ConfigService } from '@nestjs/config';
import { fcmConfig } from './fcm.config.js';

describe('fcmConfig', () => {
  const read = (env: Record<string, string>) =>
    fcmConfig(new ConfigService(env));

  it('turns escaped line breaks in the private key into real ones', () => {
    const config = read({
      FIREBASE_PRIVATE_KEY: String.raw`-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n`,
    });

    expect(config.privateKey).toBe(
      '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n',
    );
  });

  it('keeps a key that already has real line breaks', () => {
    const key = '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n';

    expect(read({ FIREBASE_PRIVATE_KEY: key }).privateKey).toBe(key);
  });

  it('leaves missing credentials empty', () => {
    expect(read({})).toEqual({
      projectId: '',
      privateKey: '',
      clientEmail: '',
    });
  });
});
