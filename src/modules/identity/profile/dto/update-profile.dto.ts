import { IsOptional, IsString, MinLength, MaxLength } from 'class-validator';
import { AsSent } from '../../../../common/utils/as-sent.util.js';
import { IsNotBlank } from '../../../../common/utils/is-not-blank.util.js';
import { IsOptionalNotNull } from '../../../../common/utils/optional-not-null.util.js';

/** Fields left out stay unchanged. */
export class UpdateProfileDto {
  @IsOptionalNotNull()
  @AsSent()
  @IsString()
  @IsNotBlank()
  @MinLength(3)
  @MaxLength(30)
  name?: string;

  /** Null clears it. */
  @IsOptional()
  @AsSent()
  @IsString()
  @IsNotBlank()
  phone?: string | null;

  /** Null clears it. */
  @IsOptional()
  @AsSent()
  @IsString()
  @IsNotBlank()
  profileImage?: string | null;
}
