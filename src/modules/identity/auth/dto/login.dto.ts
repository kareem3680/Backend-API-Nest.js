import { IsString, IsOptional } from 'class-validator';
import { IsAccountEmail } from '../../../../common/utils/email.util.js';

export class LoginDto {
  @IsAccountEmail()
  email!: string;

  @IsString()
  password!: string;

  @IsOptional()
  @IsString()
  fcmToken?: string;
}
