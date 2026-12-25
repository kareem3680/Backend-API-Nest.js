import type { User } from '../../identity/entities/user.entity.js';
import { companyContextOf } from '../../../common/utils/company-context.util.js';
export interface NotificationRecipient {
  userId: string;
  role: string;
  companyId: string | null;
}

export const toRecipient = (user: User): NotificationRecipient => ({
  userId: user.id,
  role: user.role,
  companyId: companyContextOf(user),
});
