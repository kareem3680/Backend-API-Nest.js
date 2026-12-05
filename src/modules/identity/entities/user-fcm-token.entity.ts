import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { User } from './user.entity.js';

// The token is the key: a device belongs to the account that signed in on it last.
@Entity('user_fcm_tokens')
export class UserFcmToken {
  @PrimaryColumn({ type: 'varchar' })
  token!: string;

  @Index('user_fcm_tokens_user_id_idx')
  @Column({ type: 'uuid', name: 'user_id' })
  userId!: string;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: User;
}
