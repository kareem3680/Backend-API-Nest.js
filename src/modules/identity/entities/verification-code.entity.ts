import {
  Entity,
  PrimaryColumn,
  Column,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { User } from './user.entity.js';
import {
  VERIFICATION_PURPOSES,
  type VerificationPurpose,
} from '../verification/verification.constants.js';

/**
 * The pending one-time code of a user for one purpose, at most one, and the token its
 * verification issued. The code is stored as an HMAC and cleared once verified; the token as a
 * SHA-256. For a password reset, a newer code can be pending next to a token still valid.
 */
@Entity('verification_codes')
export class VerificationCode {
  @PrimaryColumn({ type: 'uuid', name: 'user_id' })
  userId!: string;

  @PrimaryColumn({ type: 'enum', enum: VERIFICATION_PURPOSES })
  purpose!: VerificationPurpose;

  /** Null until the code has been emailed, and again once it is verified or burned. */
  @Column({ type: 'varchar', name: 'code_hash', nullable: true })
  codeHash!: string | null;

  @Column({ type: 'timestamptz', name: 'expires_at' })
  expiresAt!: Date;

  @Column({ type: 'varchar', name: 'token_hash', nullable: true })
  tokenHash!: string | null;

  @Column({ type: 'timestamptz', name: 'token_expires_at', nullable: true })
  tokenExpiresAt!: Date | null;

  /** The address an email change moves to. */
  @Column({ type: 'varchar', name: 'new_email', nullable: true })
  newEmail!: string | null;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt!: Date;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: User;
}
