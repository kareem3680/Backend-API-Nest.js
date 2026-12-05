import { Entity, Column, PrimaryColumn, Index } from 'typeorm';

// Row shape of @nestjs/authentication's RefreshTokenRecord; `id` is the SHA-256 of the token.
@Entity('refresh_tokens')
export class RefreshToken {
  @PrimaryColumn({ type: 'text' })
  id!: string;

  @Index('refresh_tokens_family_id_idx')
  @Column({ type: 'text', name: 'family_id' })
  familyId!: string;

  @Index('refresh_tokens_user_id_idx')
  @Column({ type: 'text', name: 'user_id' })
  userId!: string;

  @Column({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;

  @Column({ type: 'timestamptz', name: 'expires_at' })
  expiresAt!: Date;

  @Index('refresh_tokens_family_expires_at_idx')
  @Column({ type: 'timestamptz', name: 'family_expires_at' })
  familyExpiresAt!: Date;

  @Column({ type: 'timestamptz', name: 'used_at', nullable: true })
  usedAt!: Date | null;

  // A family counts as revoked when any of its rows is, which also covers a successor saved after the revocation.
  @Column({ type: 'boolean', default: false })
  revoked!: boolean;

  @Column({ type: 'jsonb', nullable: true })
  claims!: Record<string, unknown> | null;
}
