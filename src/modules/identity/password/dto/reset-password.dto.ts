import { IsEmail, IsString } from 'class-validator';
import { IsNewPassword } from '../../../../common/utils/password-policy.util.js';

export class ResetPasswordDto {
  @IsEmail()
  email!: string;

  @IsNewPassword()
  newPassword!: string;

  @IsString()
  confirmNewPassword!: string;
}
