import { DataSource } from 'typeorm';
import { postgresConnectionOptions } from '../config/database.config.js';
import { User } from '../modules/identity/entities/user.entity.js';
import { UserFcmToken } from '../modules/identity/entities/user-fcm-token.entity.js';
import { PasswordResetCode } from '../modules/identity/entities/password-reset-code.entity.js';
import { PasswordResetRequest } from '../modules/identity/entities/password-reset-request.entity.js';
import { Company } from '../modules/identity/entities/company.entity.js';
import { RefreshToken } from '../modules/identity/entities/refresh-token.entity.js';
import { Notification } from '../modules/notifications/entities/notification.entity.js';
import { NotificationRead } from '../modules/notifications/entities/notification-read.entity.js';
import { NotificationTargetUser } from '../modules/notifications/entities/notification-target-user.entity.js';
import { NotificationTargetRole } from '../modules/notifications/entities/notification-target-role.entity.js';
import { Lock } from '../shared/locks/entities/lock.entity.js';

export default new DataSource({
  ...postgresConnectionOptions((key) => process.env[key]),
  migrationsRun: false,
  entities: [
    User,
    UserFcmToken,
    PasswordResetCode,
    PasswordResetRequest,
    Company,
    Notification,
    NotificationRead,
    NotificationTargetUser,
    NotificationTargetRole,
    RefreshToken,
    Lock,
  ],
});
