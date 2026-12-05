import { Policy } from '@nestjs/authorization';
import type { User } from '../../modules/identity/entities/user.entity.js';

@Policy()
export class DeadLetterPolicy {
  manage(user: User | null): boolean {
    return user?.role === 'super-admin';
  }
}
