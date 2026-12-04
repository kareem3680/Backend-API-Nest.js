const BCRYPT_HASH = /^\$2[aby]\$\d{2}\$/;
const SCRYPT_HASH = /^\$scrypt\$/;

/** A hash stored before the move to scrypt; verified with bcrypt and replaced at the next sign-in. */
export const isLegacyBcryptHash = (hash: string): boolean =>
  BCRYPT_HASH.test(hash);

export const isPasswordHash = (value: string): boolean =>
  SCRYPT_HASH.test(value) || isLegacyBcryptHash(value);
