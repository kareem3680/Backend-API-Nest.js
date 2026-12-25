import {
  Entity,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  PrimaryGeneratedColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { User } from '../../identity/entities/user.entity.js';
import { Company } from '../../identity/entities/company.entity.js';
import type { UserRole } from '../../../common/constants/index.js';

@Entity('notifications')
@Index(['companyId'])
@Index(['fromUserId'])
@Index('notifications_created_at_idx', ['createdAt'])
export class Notification {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 100 })
  title!: string;

  @Column({ type: 'varchar', nullable: true, name: 'ref_id' })
  refId!: string | null;

  @Column({ type: 'text' })
  message!: string;

  @Column({ type: 'varchar', default: 'system' })
  module!: string;

  @Column({ type: 'varchar', default: 'low' })
  importance!: string;

  @Column({ type: 'uuid', nullable: true, name: 'from_user_id' })
  fromUserId!: string | null;

  @Column({ type: 'uuid', nullable: true, name: 'company_id' })
  companyId!: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt!: Date;

  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'from_user_id' })
  fromUser?: User | null;

  @ManyToOne(() => Company)
  @JoinColumn({ name: 'company_id' })
  company?: Company | null;

  /** Loaded from notification_target_users; not a column. */
  toUser?: string[];

  /** Loaded from notification_target_roles; not a column. */
  toRole?: UserRole[];
}
