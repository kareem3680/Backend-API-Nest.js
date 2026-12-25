import {
  IsOptional,
  IsInt,
  Min,
  Max,
  IsString,
  IsDateString,
} from 'class-validator';
import { Type } from 'class-transformer';

// Keeps the row offset within what PostgreSQL accepts.
export const MAX_PAGE = 1_000_000_000;

/** Digits only, unlike `Number()`, which also reads '', '0x10' and '1e2'; NaN for anything else. */
export const toDigitsNumber = (value: unknown): number =>
  (typeof value === 'string' || typeof value === 'number') &&
  /^\d+$/.test(String(value))
    ? Number(value)
    : NaN;

export class PaginationDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 10;

  @IsOptional()
  @IsString()
  sort?: string;

  @IsOptional()
  @IsString()
  fields?: string;

  @IsOptional()
  @IsString()
  keyword?: string;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}
