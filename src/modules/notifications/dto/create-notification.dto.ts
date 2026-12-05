import {
  IsString,
  IsNotEmpty,
  IsOptional,
  MaxLength,
  IsArray,
  IsUUID,
  IsIn,
} from 'class-validator';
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

  @IsOptional()
  @IsString()
  module?: string;

  @IsOptional()
  @IsString()
  @IsIn(NOTIFICATION_IMPORTANCE)
  importance?: NotificationImportance;

  @IsOptional()
  @IsUUID()
  from?: string;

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
