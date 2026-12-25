import type { I18nKey } from '@nestjs/i18n';
import { User } from '../entities/user.entity.js';

export const SESSION_ERRORS = {
  USER_NOT_FOUND: 'User not found',
  DEACTIVATED: 'Your account has been deactivated. Please contact support.',
  COMPANY_SUSPENDED: 'Your company has been suspended. Please contact support.',
  PASSWORD_CHANGED: 'Password changed recently. Please login again.',
  ENDED: 'Your session has ended. Please log in again.',
} as const;

// Their catalog keys: HTTP answers and socket refusals are translated from these.
export const SESSION_ERROR_KEYS: Record<string, I18nKey> = {
  [SESSION_ERRORS.DEACTIVATED]: 'errors.session.deactivated',
  [SESSION_ERRORS.COMPANY_SUSPENDED]: 'errors.session.companySuspended',
  [SESSION_ERRORS.PASSWORD_CHANGED]: 'errors.session.passwordChanged',
  [SESSION_ERRORS.ENDED]: 'errors.session.ended',
  [SESSION_ERRORS.USER_NOT_FOUND]: 'errors.session.userNotFound',
};

/**
 * The sign-in time, in milliseconds, that tokens carry: every token of a sign-in, refreshed
 * ones included. `iat` has a one-second resolution, too coarse to tell a sign-in made just
 * before a password change from the one made right after it.
 */
export const SIGNED_IN_AT_CLAIM = 'signed_in_at_ms';

/**
 * The password version a sign-in verified: `changedPasswordAt` read in the same row as the hash
 * that was checked. A log-in that checked the old password while it was being changed carries
 * the old version, so its tokens are refused whatever their sign-in time.
 */
export const PASSWORD_VERSION_CLAIM = 'password_version';

export const passwordVersionOf = (user: User): number =>
  user.changedPasswordAt?.getTime() ?? 0;

/**
 * The account's session version when the sign-in was made. Log-out, a password change and a
 * deactivation raise the account's version, which refuses every token issued before.
 */
export const SESSION_VERSION_CLAIM = 'session_version';

/** Expects the company relation to be loaded; a missing relation counts as suspended. */
export const isCompanySuspended = (user: User): boolean =>
  user.companyId !== null && user.company?.active !== true;

/**
 * Why a session for this user must be refused, or null. `issuedAt` is the token's `iat` in
 * seconds; `signedInAtMs` its sign-in time and `passwordVersion` the password version it
 * verified, which tokens issued before those claims existed lack. `sessionVersion` is left out
 * when the account itself is checked rather than one of its sessions.
 */
export const getSessionError = (
  user: User | null,
  issuedAt?: number,
  signedInAtMs?: number,
  passwordVersion?: number,
  sessionVersion?: number,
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

  if (
    passwordVersion !== undefined &&
    passwordVersion !== passwordVersionOf(user)
  ) {
    return SESSION_ERRORS.PASSWORD_CHANGED;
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

  if (
    sessionVersion !== undefined &&
    sessionVersion !== (user.sessionVersion ?? 0)
  ) {
    return SESSION_ERRORS.ENDED;
  }

  return null;
};

const numberClaim = (value: unknown): number | undefined =>
  typeof value === 'number' ? value : undefined;

/**
 * `getSessionError` for a token's claims: access tokens, socket handshakes and refreshes. A
 * token without a session version was issued before versions existed, when every account was at 0.
 */
export const getTokenSessionError = (
  user: User | null,
  claims: Record<string, unknown>,
): string | null =>
  getSessionError(
    user,
    numberClaim(claims.iat),
    numberClaim(claims[SIGNED_IN_AT_CLAIM]),
    numberClaim(claims[PASSWORD_VERSION_CLAIM]),
    numberClaim(claims[SESSION_VERSION_CLAIM]) ?? 0,
  );
