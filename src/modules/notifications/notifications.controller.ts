import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Query,
  Param,
  Req,
  ParseUUIDPipe,
} from '@nestjs/common';
import { NotificationsService } from './notifications.service.js';
import { CreateNotificationDto } from './dto/create-notification.dto.js';
import { NotificationResponseDto } from './dto/notification-response.dto.js';
import { Can } from '@nestjs/authorization';
import { NotificationPolicy } from './policies/notification.policy.js';
import { companyContextOf } from '../../common/utils/company-context.util.js';
import { NotificationQueryDto } from './dto/notification-query.dto.js';
import { PaginatedResponseDto } from '../../common/dto/paginated-response.dto.js';
import type { Request } from '../../common/interfaces/request.interface.js';
import { NotificationRecipient } from './interfaces/notification-recipient.interface.js';

@Controller('notifications')
@Can(NotificationPolicy, 'read')
export class NotificationsController {
  constructor(private notificationsService: NotificationsService) {}

  private toRecipient(req: Request): NotificationRecipient {
    return {
      userId: req.user!.id,
      role: req.user!.role,
      companyId: companyContextOf(req.user!),
    };
  }

  @Post()
  @Can(NotificationPolicy, 'send')
  async createNotification(
    @Body() createNotificationDto: CreateNotificationDto,
    @Req() req: Request,
  ): Promise<NotificationResponseDto> {
    return this.notificationsService.createNotification(
      createNotificationDto,
      req.user!.id,
      companyContextOf(req.user!),
    );
  }

  @Post('send')
  @Can(NotificationPolicy, 'send')
  async createAndSendNotification(
    @Body() createNotificationDto: CreateNotificationDto,
    @Req() req: Request,
  ): Promise<NotificationResponseDto> {
    return this.notificationsService.createAndSendNotification(
      createNotificationDto,
      req.user!.id,
      companyContextOf(req.user!),
    );
  }

  @Get()
  async getMyNotifications(
    @Req() req: Request,
    @Query() paginationDto: NotificationQueryDto,
    @Query() query: Record<string, unknown>,
  ): Promise<PaginatedResponseDto<NotificationResponseDto>> {
    const allQuery = { ...paginationDto, ...query };
    return this.notificationsService.getUserNotifications(
      this.toRecipient(req),
      paginationDto,
      allQuery,
    );
  }

  @Get('unread/count')
  async getUnreadCount(@Req() req: Request): Promise<{ count: number }> {
    const count = await this.notificationsService.getUnreadCount(
      this.toRecipient(req),
    );
    return { count };
  }

  @Patch('mark/:id')
  async markAsRead(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ): Promise<NotificationResponseDto> {
    return this.notificationsService.markAsRead(id, this.toRecipient(req));
  }

  @Patch('mark-all')
  async markAllAsRead(@Req() req: Request): Promise<{ modifiedCount: number }> {
    return this.notificationsService.markAllAsRead(this.toRecipient(req));
  }
}
