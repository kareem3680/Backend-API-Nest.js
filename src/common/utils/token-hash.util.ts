import { createHash, createHmac, timingSafeEqual } from 'crypto';

export const sha256Hex = (value: string): string =>
  createHash('sha256').update(value).digest('hex');

export const hmacSha256Hex = (key: string, value: string): string =>
  createHmac('sha256', key).update(value).digest('hex');

/** Compares two hex digests in constant time. */
export const equalHex = (actualHex: string, expectedHex: string): boolean => {
  const actual = Buffer.from(actualHex, 'hex');
  const expected = Buffer.from(expectedHex, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
};
