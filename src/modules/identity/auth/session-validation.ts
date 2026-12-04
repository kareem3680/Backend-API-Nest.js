import { isGlobalRole } from '../../../common/constants/index.js';
import { JwtPayload } from '../../../common/interfaces/jwt-payload.interface.js';
import { User } from '../entities/user.entity.js';

export const SESSION_ERRORS = {
  WRONG_TOKEN_TYPE: 'Invalid token type',
  USER_NOT_FOUND: 'User not found',
  DEACTIVATED: 'Your account has been deactivated. Please contact support.',
  COMPANY_SUSPENDED: 'Your company has been suspended. Please contact support.',
  PASSWORD_CHANGED: 'Password changed recently. Please login again.',
  COMPANY_MISMATCH: 'Company mismatch',
} as const;

/** Expects the company relation to be loaded; a missing relation counts as suspended. */
export const isCompanySuspended = (user: User): boolean =>
  user.companyId !== null && user.company?.active !== true;

export const getSessionError = (
  payload: JwtPayload,
  user: User | null,
): string | null => {
  if (payload.type !== 'access') {
    return SESSION_ERRORS.WRONG_TOKEN_TYPE;
  }

  if (!user) {
    return SESSION_ERRORS.USER_NOT_FOUND;
  }

  if (!user.active) {
    return SESSION_ERRORS.DEACTIVATED;
  }

  if (isCompanySuspended(user)) {
    return SESSION_ERRORS.COMPANY_SUSPENDED;
  }

  if (user.changedPasswordAt && payload.iat) {
    const changedTime = Math.floor(user.changedPasswordAt.getTime() / 1000);
    if (changedTime > payload.iat) {
      return SESSION_ERRORS.PASSWORD_CHANGED;
    }
  }

  if (
    !isGlobalRole(user.role) &&
    user.companyId !== (payload.companyId ?? null)
  ) {
    return SESSION_ERRORS.COMPANY_MISMATCH;
  }

  return null;
};
