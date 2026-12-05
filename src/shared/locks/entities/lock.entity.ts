import { Entity, Column, PrimaryColumn } from 'typeorm';

// Row shape for @nestjs/locks; `fencing_token` comes from the locks_fencing_token_seq sequence.
@Entity('locks')
export class Lock {
  @PrimaryColumn({ type: 'text' })
  key!: string;

  // Null once released; the row stays so the key's fencing tokens keep growing.
  @Column({ type: 'text', nullable: true })
  owner!: string | null;

  @Column({ type: 'bigint', name: 'fencing_token' })
  fencingToken!: string;

  // Set and compared on the database clock, so every instance agrees on expiry.
  @Column({ type: 'timestamptz', name: 'expires_at' })
  expiresAt!: Date;
}
