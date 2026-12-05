import { Entity, PrimaryColumn, ManyToOne, JoinColumn, Index } from 'typeorm';
import { Notification } from './notification.entity.js';
import { User } from '../../identity/entities/user.entity.js';

@Entity('notification_target_users')
@Index(['userId'])
export class NotificationTargetUser {
  @PrimaryColumn({ type: 'uuid', name: 'notification_id' })
  notificationId!: string;

  @PrimaryColumn({ type: 'uuid', name: 'user_id' })
  userId!: string;

  @ManyToOne(() => Notification, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'notification_id' })
  notification?: Notification;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: User;
}
