import { Entity, PrimaryColumn, ManyToOne, JoinColumn } from 'typeorm';
import { Notification } from './notification.entity.js';
import { USER_ROLES, type UserRole } from '../../../common/constants/index.js';

/** A role reached within the notification's company. */
@Entity('notification_target_roles')
export class NotificationTargetRole {
  @PrimaryColumn({ type: 'uuid', name: 'notification_id' })
  notificationId!: string;

  @PrimaryColumn({
    type: 'enum',
    enum: USER_ROLES,
    enumName: 'users_role_enum',
  })
  role!: UserRole;

  @ManyToOne(() => Notification, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'notification_id' })
  notification?: Notification;
}
