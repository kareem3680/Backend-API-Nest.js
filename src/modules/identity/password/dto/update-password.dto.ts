import { IsString, MinLength, Matches } from 'class-validator';
import { i18nValidationMessage } from '@nestjs/i18n';

export class UpdatePasswordDto {
  @IsString()
  currentPassword!: string;

  @IsString()
  @MinLength(5)
  @Matches(/(?=.*[a-zA-Z])(?=.*\d)/, {
    message: i18nValidationMessage('validation.passwordStrength'),
  })
  newPassword!: string;

  @IsString()
  newPasswordConfirm!: string;
}
