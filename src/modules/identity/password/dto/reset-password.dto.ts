import { IsString } from 'class-validator';
import { IsNewPassword } from '../../../../common/utils/password-policy.util.js';
import { IsVerificationToken } from '../../../../common/utils/verification-token.util.js';
import { IsAccountEmail } from '../../../../common/utils/email.util.js';

export class ResetPasswordDto {
  @IsAccountEmail()
  email!: string;

  @IsVerificationToken()
  verificationToken!: string;

  @IsNewPassword()
  newPassword!: string;

  @IsString()
  confirmNewPassword!: string;
}
