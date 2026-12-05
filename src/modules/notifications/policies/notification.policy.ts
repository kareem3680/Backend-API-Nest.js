import { Policy } from '@nestjs/authorization';
import type { User } from '../../identity/entities/user.entity.js';
import { isGlobalRole } from '../../../common/constants/index.js';

@Policy()
export class NotificationPolicy {
  send(user: User | null): boolean {
    return !!user && isGlobalRole(user.role);
  }

  /** Reading needs a recipient scope: a global role, or a company. */
  read(user: User | null): boolean {
    return !!user && (isGlobalRole(user.role) || !!user.companyId);
  }
}
