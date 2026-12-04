import { User } from '../entities/user.entity.js';

export const SESSION_ERRORS = {
  USER_NOT_FOUND: 'User not found',
  DEACTIVATED: 'Your account has been deactivated. Please contact support.',
  COMPANY_SUSPENDED: 'Your company has been suspended. Please contact support.',
  PASSWORD_CHANGED: 'Password changed recently. Please login again.',
} as const;

/** Expects the company relation to be loaded; a missing relation counts as suspended. */
export const isCompanySuspended = (user: User): boolean =>
  user.companyId !== null && user.company?.active !== true;

/** Why a session for this user must be refused, or null; `issuedAt` is the token's `iat` in seconds. */
export const getSessionError = (
  user: User | null,
  issuedAt?: number,
): string | null => {
  if (!user) {
    return SESSION_ERRORS.USER_NOT_FOUND;
  }

  if (!user.active) {
    return SESSION_ERRORS.DEACTIVATED;
  }

  if (isCompanySuspended(user)) {
    return SESSION_ERRORS.COMPANY_SUSPENDED;
  }

  if (user.changedPasswordAt && issuedAt !== undefined) {
    const changedTime = Math.floor(user.changedPasswordAt.getTime() / 1000);
    if (changedTime > issuedAt) {
      return SESSION_ERRORS.PASSWORD_CHANGED;
    }
  }

  return null;
};
