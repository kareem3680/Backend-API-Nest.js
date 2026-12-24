import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsEmail } from 'class-validator';

/** Account emails are stored, compared and looked up in this form only. */
export const normalizeEmail = (email: string): string =>
  email.trim().toLowerCase();

/** An account email from outside: normalized before it is validated and used. */
export const IsAccountEmail = (): PropertyDecorator =>
  applyDecorators(
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' ? normalizeEmail(value) : value,
    ),
    IsEmail(),
  );
