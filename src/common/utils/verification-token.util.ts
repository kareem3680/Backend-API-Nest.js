import { applyDecorators } from '@nestjs/common';
import { IsString, Matches } from 'class-validator';
import { i18nValidationMessage } from '@nestjs/i18n';

/** The token a verified code returns: 32 random bytes, base64url. */
export const IsVerificationToken = (): PropertyDecorator =>
  applyDecorators(
    IsString(),
    Matches(/^[\w-]{43}$/, {
      message: i18nValidationMessage('validation.verificationTokenFormat'),
    }),
  );
