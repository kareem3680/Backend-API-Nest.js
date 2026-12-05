import { IsEmail, Matches } from 'class-validator';
import { i18nValidationMessage } from '@nestjs/i18n';

export class VerifyResetCodeDto {
  @IsEmail()
  email!: string;

  @Matches(/^\d{6}$/, {
    message: i18nValidationMessage('validation.resetCodeFormat'),
  })
  resetCode!: string;
}
