import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { User } from './user.entity.js';
import {
  VERIFICATION_PURPOSES,
  type VerificationPurpose,
} from '../verification/verification.constants.js';

/** One accepted code request; the recent ones of the same purpose throttle the next. */
@Entity('verification_requests')
@Index('verification_requests_user_id_purpose_requested_at_idx', [
  'userId',
  'purpose',
  'requestedAt',
])
export class VerificationRequest {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'user_id' })
  userId!: string;

  @Column({ type: 'enum', enum: VERIFICATION_PURPOSES })
  purpose!: VerificationPurpose;

  @Column({ type: 'timestamptz', name: 'requested_at' })
  requestedAt!: Date;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: User;
}
