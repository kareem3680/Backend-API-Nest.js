import { isGlobalRole } from '../constants/index.js';
import type { User } from '../../modules/identity/entities/user.entity.js';

/** The company a request acts within: none for global roles, the user's own otherwise. */
export const companyContextOf = (
  user: Pick<User, 'role' | 'companyId'>,
): string | null => (isGlobalRole(user.role) ? null : user.companyId);
