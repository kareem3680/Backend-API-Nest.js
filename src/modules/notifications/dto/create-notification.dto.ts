import {
  IsString,
  IsNotEmpty,
  IsOptional,
  MaxLength,
  IsArray,
  IsUUID,
  IsIn,
} from 'class-validator';
import { IsOptionalNotNull } from '../../../common/utils/optional-not-null.util.js';
import { USER_ROLES, type UserRole } from '../../../common/constants/index.js';
import {
  NOTIFICATION_IMPORTANCE,
  type NotificationImportance,
} from '../constants/notification.constants.js';

export class CreateNotificationDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  title!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  message!: string;

  @IsOptional()
  @IsString()
  refId?: string;

  @IsOptionalNotNull()
  @IsString()
  module?: string;

  @IsOptionalNotNull()
  @IsString()
  @IsIn(NOTIFICATION_IMPORTANCE)
  importance?: NotificationImportance;

  @IsOptional()
  @IsArray()
  @IsIn(USER_ROLES, { each: true })
  toRole?: UserRole[];

  @IsOptional()
  @IsArray()
  @IsUUID(4, { each: true })
  toUser?: string[];

  @IsOptional()
  @IsUUID()
  companyId?: string;
}
