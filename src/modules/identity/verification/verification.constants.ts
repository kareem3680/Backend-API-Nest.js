export const VERIFICATION_PURPOSES = [
  'password-reset',
  'email-change',
] as const;
export type VerificationPurpose = (typeof VERIFICATION_PURPOSES)[number];

export const VERIFICATION_CODE_TTL_MS = 10 * 60 * 1000;
export const VERIFICATION_TOKEN_TTL_MS = 10 * 60 * 1000;

export const verificationAttemptsKey = (
  purpose: VerificationPurpose,
  userId: string,
): string => `verification:attempts:${purpose}:${userId}`;
