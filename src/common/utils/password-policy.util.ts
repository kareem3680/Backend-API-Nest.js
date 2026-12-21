import { applyDecorators } from '@nestjs/common';
import { i18nValidationMessage } from '@nestjs/i18n';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

export const PASSWORD_MIN_LENGTH = 8;
// Bounds the hashing work a single request can cause.
export const PASSWORD_MAX_LENGTH = 128;

/** The rule for every password that gets stored: API requests and the seeded super admin alike. */
export const IsNewPassword = () =>
  applyDecorators(
    IsString(),
    MinLength(PASSWORD_MIN_LENGTH),
    MaxLength(PASSWORD_MAX_LENGTH),
    Matches(/(?=.*[a-zA-Z])(?=.*\d)/, {
      message: i18nValidationMessage('validation.passwordStrength'),
    }),
  );
