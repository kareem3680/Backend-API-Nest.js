import { Policy } from '@nestjs/authorization';
import type { User } from '../../entities/user.entity.js';
import {
  isGlobalRole,
  type UserRole,
} from '../../../../common/constants/index.js';

type Manager = Pick<User, 'id' | 'role'>;
type ManagedUser = Pick<User, 'id' | 'role'>;

@Policy()
export class UserManagementPolicy {
  /** The admin dashboard is for global roles. */
  access(user: User | null): boolean {
    return !!user && isGlobalRole(user.role);
  }

  /** Only the super admin hands out the admin role, at creation or later. */
  grantRole(user: Pick<User, 'role'>, role: UserRole): boolean {
    return role !== 'admin' || user.role === 'super-admin';
  }

  /** Nobody changes their own account here; only the super admin manages admin accounts. */
  manage(user: Manager, target: ManagedUser): boolean {
    if (target.id === user.id) {
      return false;
    }
    return user.role === 'super-admin' || !isGlobalRole(target.role);
  }
}
