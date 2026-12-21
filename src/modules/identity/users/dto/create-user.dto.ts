import {
  IsString,
  IsEmail,
  IsOptional,
  MinLength,
  MaxLength,
  IsIn,
  IsUUID,
} from 'class-validator';
import { USER_ROLES, UserRole } from '../../../../common/constants/index.js';
import { IsNewPassword } from '../../../../common/utils/password-policy.util.js';

export class CreateUserDto {
  @IsString()
  @MinLength(3)
  @MaxLength(30)
  name!: string;

  @IsOptional()
  @IsString()
  profileImage?: string;

  @IsEmail()
  email!: string;

  @IsIn(USER_ROLES.filter((r) => r !== 'super-admin'))
  role!: Exclude<UserRole, 'super-admin'>;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsNewPassword()
  password!: string;

  @IsString()
  passwordConfirmation!: string;

  @IsOptional()
  @IsString()
  position?: string;

  @IsOptional()
  @IsUUID()
  companyId?: string;
}
