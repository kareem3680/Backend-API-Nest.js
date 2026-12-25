// Values that have appeared in this repository's examples and docs, so anyone can read them.
// Kept even after an example changes: a copy of an older example may still be deployed.
const PUBLISHED_SECRETS: ReadonlySet<string> = new Set([
  'your-super-secret-jwt-key',
  'replace-with-a-random-secret-of-at-least-32-bytes',
  'replace-with-another-random-secret-of-at-least-32-bytes',
  'your_jwt_secret_key_here',
  'your_otp_hmac_secret_here',
]);

const PUBLISHED_ADMIN_PASSWORDS: ReadonlySet<string> = new Set([
  'Admin@123456',
  'Super@123456',
  'your-password-with-at-least-5-characters-and-a-letter-and-a-number',
  'your-password-with-at-least-8-characters-and-a-letter-and-a-number',
]);

/** Throws when a signing or hashing key is a published example value; names the variable only. */
export const refusePublishedSecret = (name: string, value: string): void => {
  if (PUBLISHED_SECRETS.has(value.trim())) {
    throw new Error(
      `${name} is a published example value: generate your own, e.g. openssl rand -base64 32`,
    );
  }
};

export const isPublishedAdminPassword = (value: string): boolean =>
  PUBLISHED_ADMIN_PASSWORDS.has(value);
