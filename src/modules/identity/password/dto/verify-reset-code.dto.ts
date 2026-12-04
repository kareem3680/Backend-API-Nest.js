import { IsEmail, Matches } from 'class-validator';

export class VerifyResetCodeDto {
  @IsEmail()
  email!: string;

  @Matches(/^\d{6}$/, { message: 'resetCode must be a 6-digit code' })
  resetCode!: string;
}
