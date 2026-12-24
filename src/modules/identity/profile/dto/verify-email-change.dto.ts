import { Matches } from 'class-validator';
import { i18nValidationMessage } from '@nestjs/i18n';

export class VerifyEmailChangeDto {
  @Matches(/^\d{6}$/, {
    message: i18nValidationMessage('validation.codeFormat'),
  })
  code!: string;
}
