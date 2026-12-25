import { Matches } from 'class-validator';
import { i18nValidationMessage } from '@nestjs/i18n';

/** Text with at least one character that is not a space. */
export const IsNotBlank = (): PropertyDecorator =>
  Matches(/\S/, { message: i18nValidationMessage('validation.isNotEmpty') });
