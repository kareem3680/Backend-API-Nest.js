import { parseTrustProxy } from './configuration.js';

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
