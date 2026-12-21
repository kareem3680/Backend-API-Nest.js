import { IsOptional, IsString, IsIn, IsUUID } from 'class-validator';
import { USER_ROLES, UserRole } from '../../../../common/constants/index.js';

export class UpdateUserDto {
  @IsOptional()
  @IsIn(USER_ROLES.filter((r) => r !== 'super-admin'))
  role?: Exclude<UserRole, 'super-admin'>;

  @IsOptional()
  @IsString()
  position?: string;

  /** Required, and only accepted, when a global account moves to a company role. */
  @IsOptional()
  @IsUUID()
  companyId?: string;
}
