import { Transform } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  MAX_PAGE,
  toDigitsNumber,
} from '../../../common/dto/pagination.dto.js';
import { AsSent } from '../../../common/utils/as-sent.util.js';
import { IsNotBlank } from '../../../common/utils/is-not-blank.util.js';

export class DeadLetterQueryDto {
  @IsOptional()
  @AsSent()
  @IsString()
  @IsNotBlank()
  @MaxLength(100)
  topic?: string;

  @IsOptional()
  @AsSent()
  @Transform(({ value }) => toDigitsNumber(value))
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE)
  page: number = 1;

  @IsOptional()
  @AsSent()
  @Transform(({ value }) => toDigitsNumber(value))
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 10;
}
