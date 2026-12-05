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

@Entity('users')
@Unique(['companyId', 'jobId'])
@Index(['companyId'])
@Index('users_single_super_admin_idx', ['role'], {
  unique: true,
  where: `"role" = 'super-admin'`,
})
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

  @Column({ type: 'timestamp', nullable: true, name: 'changed_password_at' })
  changedPasswordAt!: Date | null;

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
    type: 'timestamp',
    default: () => 'CURRENT_TIMESTAMP',
    name: 'hire_date',
  })
  hireDate!: Date;

  @Column({ type: 'uuid', nullable: true, name: 'company_id' })
  companyId!: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @ManyToOne(() => Company, (company) => company.users)
  @JoinColumn({ name: 'company_id' })
  company!: Company | null;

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
