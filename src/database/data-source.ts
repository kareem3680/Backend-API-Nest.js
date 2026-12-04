import { DataSource } from 'typeorm';
import { postgresConnectionOptions } from '../config/database.config.js';
import { User } from '../modules/identity/entities/user.entity.js';
import { Company } from '../modules/identity/entities/company.entity.js';
import { RefreshToken } from '../modules/identity/entities/refresh-token.entity.js';
import { Notification } from '../modules/notifications/entities/notification.entity.js';
import { NotificationRead } from '../modules/notifications/entities/notification-read.entity.js';
import { Lock } from '../shared/locks/entities/lock.entity.js';

export default new DataSource({
  ...postgresConnectionOptions((key) => process.env[key]),
  migrationsRun: false,
  entities: [User, Company, Notification, NotificationRead, RefreshToken, Lock],
});
