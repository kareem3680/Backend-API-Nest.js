export const RESET_CODE_TTL_MS = 10 * 60 * 1000;

export const resetAttemptsKey = (userId: string): string =>
  `password-reset:attempts:${userId}`;
