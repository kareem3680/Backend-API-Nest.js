import { IsIn, IsOptional } from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto.js';

export class NotificationQueryDto extends PaginationDto {
  @IsOptional()
  @IsIn(['read', 'unread'])
  status?: 'read' | 'unread';
}
