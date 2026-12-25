import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsByteLength, IsString } from 'class-validator';

// The token is a primary key, and PostgreSQL refuses to index a value much longer than this.
const MAX_BYTES = 2048;

export const IsFcmToken = (minBytes = 1): PropertyDecorator =>
  applyDecorators(
    // The value as sent: implicit conversion would turn an object into the text "[object Object]".
    Transform(
      ({ obj, key }: { obj: Record<string, unknown>; key: string }) => obj[key],
    ),
    IsString(),
    IsByteLength(minBytes, MAX_BYTES),
  );
