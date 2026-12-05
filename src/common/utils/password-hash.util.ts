const SCRYPT_HASH = /^\$scrypt\$/;

export const isPasswordHash = (value: string): boolean =>
  SCRYPT_HASH.test(value);
