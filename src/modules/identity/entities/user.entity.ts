import {
  Entity,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  PrimaryGeneratedColumn,
  ManyToOne,
  JoinColumn,
  BeforeInsert,
  BeforeUpdate,
  Index,
  Unique,
} from 'typeorm';
import { Company } from './company.entity.js';
import * as constants from '../../../common/constants/index.js';
import { isPasswordHash } from '../../../common/utils/password-hash.util.js';
import { normalizeEmail } from '../../../common/utils/email.util.js';

@Entity('users')
@Unique(['companyId', 'jobId'])
@Index(['companyId'])
@Index('users_single_super_admin_idx', ['role'], {
  unique: true,
  where: `"role" = 'super-admin'`,
})
// A unique index on lower(email), made by the NormalizeUserEmails migration. TypeORM cannot
// express it, so it is only declared, to keep schema sync from dropping it; the plain unique
// constraint stays for exact lookups.
@Index('users_email_lower_idx', { synchronize: false })
export class User {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 30 })
  name!: string;

  @Column({ type: 'varchar', nullable: true, unique: true })
  email!: string | null;

  @Column({ type: 'varchar', nullable: true, name: 'profile_image' })
  profileImage!: string | null;

  @Column({ type: 'varchar', nullable: true })
  phone!: string | null;

  @Column({ type: 'varchar', select: false })
  password!: string;

  @Column({ type: 'timestamptz', nullable: true, name: 'changed_password_at' })
  changedPasswordAt!: Date | null;

  // Raised whenever the account's sessions end; tokens of an earlier version are refused.
  @Column({ type: 'int', default: 0, name: 'session_version' })
  sessionVersion!: number;

  @Column({ type: 'boolean', default: true })
  active!: boolean;

  @Column({ type: 'enum', enum: constants.USER_ROLES, default: 'user' })
  role!: constants.UserRole;

  @Column({ type: 'varchar', nullable: true })
  position!: string | null;

  @Column({
    type: 'int',
    nullable: true,
    name: 'job_id',
  })
  jobId!: number | null;

  @Column({
    type: 'timestamptz',
    default: () => 'CURRENT_TIMESTAMP',
    name: 'hire_date',
  })
  hireDate!: Date;

  @Column({ type: 'uuid', nullable: true, name: 'company_id' })
  companyId!: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt!: Date;

  @ManyToOne(() => Company, (company) => company.users)
  @JoinColumn({ name: 'company_id' })
  company!: Company | null;

  @BeforeInsert()
  @BeforeUpdate()
  normalizeEmail(): void {
    if (this.email) {
      this.email = normalizeEmail(this.email);
    }
  }

  @BeforeInsert()
  @BeforeUpdate()
  assertPasswordHashed(): void {
    if (this.password !== undefined && !isPasswordHash(this.password)) {
      throw new Error(
        'Passwords must be hashed with PasswordHasher before they are stored',
      );
    }
  }
}
