import '../config/load-env.js';
import { DataSource } from 'typeorm';
import { checkTimeZone } from '../config/time-zone.js';
import { LoggerService } from '../common/utils/logger.util.js';
import { postgresConnectionOptions } from '../config/database.config.js';
import { User } from '../modules/identity/entities/user.entity.js';
import { UserFcmToken } from '../modules/identity/entities/user-fcm-token.entity.js';
import { VerificationCode } from '../modules/identity/entities/verification-code.entity.js';
import { VerificationRequest } from '../modules/identity/entities/verification-request.entity.js';
import { Company } from '../modules/identity/entities/company.entity.js';
import { RefreshToken } from '../modules/identity/entities/refresh-token.entity.js';
import { Notification } from '../modules/notifications/entities/notification.entity.js';
import { NotificationRead } from '../modules/notifications/entities/notification-read.entity.js';
import { NotificationTargetUser } from '../modules/notifications/entities/notification-target-user.entity.js';
import { NotificationTargetRole } from '../modules/notifications/entities/notification-target-role.entity.js';
import { Lock } from '../shared/locks/entities/lock.entity.js';

checkTimeZone(new LoggerService('DataSource'));

export default new DataSource({
  ...postgresConnectionOptions((key) => process.env[key]),
  migrationsRun: false,
  entities: [
    User,
    UserFcmToken,
    VerificationCode,
    VerificationRequest,
    Company,
    Notification,
    NotificationRead,
    NotificationTargetUser,
    NotificationTargetRole,
    RefreshToken,
    Lock,
  ],
});
