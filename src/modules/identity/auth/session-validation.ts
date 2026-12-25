import type { I18nKey } from '@nestjs/i18n';
import { User } from '../entities/user.entity.js';

export const SESSION_ERRORS = {
  USER_NOT_FOUND: 'User not found',
  DEACTIVATED: 'Your account has been deactivated. Please contact support.',
  COMPANY_SUSPENDED: 'Your company has been suspended. Please contact support.',
  PASSWORD_CHANGED: 'Password changed recently. Please login again.',
} as const;

// Their catalog keys: HTTP answers and socket refusals are translated from these.
export const SESSION_ERROR_KEYS: Record<string, I18nKey> = {
  [SESSION_ERRORS.DEACTIVATED]: 'errors.session.deactivated',
  [SESSION_ERRORS.COMPANY_SUSPENDED]: 'errors.session.companySuspended',
  [SESSION_ERRORS.PASSWORD_CHANGED]: 'errors.session.passwordChanged',
  [SESSION_ERRORS.USER_NOT_FOUND]: 'errors.session.userNotFound',
};

/**
 * The sign-in time, in milliseconds, that tokens carry: every token of a sign-in, refreshed
 * ones included. `iat` has a one-second resolution, too coarse to tell a sign-in made just
 * before a password change from the one made right after it.
 */
export const SIGNED_IN_AT_CLAIM = 'signed_in_at_ms';

/** Expects the company relation to be loaded; a missing relation counts as suspended. */
export const isCompanySuspended = (user: User): boolean =>
  user.companyId !== null && user.company?.active !== true;

/**
 * Why a session for this user must be refused, or null. `issuedAt` is the token's `iat` in
 * seconds; `signedInAtMs` its sign-in time, which tokens issued before the claim existed lack.
 */
export const getSessionError = (
  user: User | null,
  issuedAt?: number,
  signedInAtMs?: number,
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

  if (user.changedPasswordAt) {
    const changedAt = user.changedPasswordAt.getTime();
    const refused =
      signedInAtMs !== undefined
        ? changedAt > signedInAtMs
        : issuedAt !== undefined && Math.floor(changedAt / 1000) > issuedAt;
    if (refused) {
      return SESSION_ERRORS.PASSWORD_CHANGED;
    }
  }

  return null;
};
