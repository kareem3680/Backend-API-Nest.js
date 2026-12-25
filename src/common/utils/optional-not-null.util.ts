import { ValidateIf } from 'class-validator';

/**
 * A field that may be left out but not sent as null, for columns that cannot hold null:
 * `@IsOptional()` would let the null through to the database.
 */
export const IsOptionalNotNull = (): PropertyDecorator =>
  ValidateIf((_, value) => value !== undefined);
