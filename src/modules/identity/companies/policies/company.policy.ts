import { Policy } from '@nestjs/authorization';
import type { User } from '../../entities/user.entity.js';

@Policy()
export class CompanyPolicy {
  manage(user: User | null): boolean {
    return user?.role === 'super-admin';
  }
}
