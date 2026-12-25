import { IsString, IsOptional } from 'class-validator';
import { IsFcmToken } from '../../../../common/utils/fcm-token.util.js';
import { IsAccountEmail } from '../../../../common/utils/email.util.js';

export class LoginDto {
  @IsAccountEmail()
  email!: string;

  @IsString()
  password!: string;

  @IsOptional()
  // Empty means no device, as when it is left out.
  @IsFcmToken(0)
  fcmToken?: string;
}
