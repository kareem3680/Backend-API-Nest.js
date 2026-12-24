import { Matches } from 'class-validator';
import { i18nValidationMessage } from '@nestjs/i18n';
import { IsAccountEmail } from '../../../../common/utils/email.util.js';

export class VerifyResetCodeDto {
  @IsAccountEmail()
  email!: string;

  @Matches(/^\d{6}$/, {
    message: i18nValidationMessage('validation.resetCodeFormat'),
  })
  resetCode!: string;
}
