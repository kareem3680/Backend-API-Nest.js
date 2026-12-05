import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto.js';
import {
  NOTIFICATION_IMPORTANCE,
  type NotificationImportance,
} from '../constants/notification.constants.js';

export class NotificationQueryDto extends PaginationDto {
  @IsOptional()
  @IsIn(['read', 'unread'])
  status?: 'read' | 'unread';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  module?: string;

  @IsOptional()
  @IsIn(NOTIFICATION_IMPORTANCE)
  importance?: NotificationImportance;
}
