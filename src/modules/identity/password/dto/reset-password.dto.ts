import { IsEmail, IsString, MinLength, Matches } from 'class-validator';
import { i18nValidationMessage } from '@nestjs/i18n';

export class ResetPasswordDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(5)
  @Matches(/(?=.*[a-zA-Z])(?=.*\d)/, {
    message: i18nValidationMessage('validation.passwordStrength'),
  })
  newPassword!: string;

  @IsString()
  confirmNewPassword!: string;
}
