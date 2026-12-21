import { IsString } from 'class-validator';
import { IsNewPassword } from '../../../../common/utils/password-policy.util.js';

export class UpdatePasswordDto {
  @IsString()
  currentPassword!: string;

  @IsNewPassword()
  newPassword!: string;

  @IsString()
  newPasswordConfirm!: string;
}
