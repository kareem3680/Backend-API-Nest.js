import {
  IsString,
  IsEmail,
  IsOptional,
  MinLength,
  MaxLength,
  IsIn,
} from 'class-validator';
import { IsOptionalNotNull } from '../../../../common/utils/optional-not-null.util.js';
import * as constants from '../../../../common/constants/index.js';

export class UpdateCompanyDto {
  @IsOptionalNotNull()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name?: string;

  @IsOptionalNotNull()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  nameAr?: string;

  @IsOptionalNotNull()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  nameEn?: string;

  @IsOptional()
  @IsString()
  companyImage?: string;

  @IsOptionalNotNull()
  @IsEmail()
  email?: string;

  @IsOptionalNotNull()
  @IsString()
  phone?: string;

  @IsOptionalNotNull()
  @IsString()
  whatsapp?: string;

  @IsOptionalNotNull()
  @IsString()
  @MinLength(5)
  @MaxLength(50)
  commercialRegisterNumber?: string;

  @IsOptionalNotNull()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  country?: string;

  @IsOptionalNotNull()
  @IsString()
  @MinLength(3)
  @MaxLength(100)
  politicalManager?: string;

  @IsOptional()
  @IsString()
  activityType?: string;

  @IsOptional()
  @IsString()
  legalData?: string;

  @IsOptionalNotNull()
  @IsString()
  @MinLength(5)
  @MaxLength(50)
  taxNumber?: string;

  @IsOptionalNotNull()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  legalEntityName?: string;

  @IsOptionalNotNull()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  city?: string;

  @IsOptionalNotNull()
  @IsIn(constants.COMPANY_LEGAL_STATES)
  legalState?: constants.CompanyLegalState;
}
