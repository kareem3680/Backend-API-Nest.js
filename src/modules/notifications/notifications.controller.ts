import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Query,
  Param,
  UseGuards,
  Req,
  ParseUUIDPipe,
} from '@nestjs/common';
import { NotificationsService } from './notifications.service.js';
import { CreateNotificationDto } from './dto/create-notification.dto.js';
import { NotificationResponseDto } from './dto/notification-response.dto.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { CompanyContextGuard } from '../../common/guards/company-context.guard.js';
import { NotificationQueryDto } from './dto/notification-query.dto.js';
import { PaginatedResponseDto } from '../../common/dto/paginated-response.dto.js';
import type { Request } from '../../common/interfaces/request.interface.js';
import { NotificationRecipient } from './interfaces/notification-recipient.interface.js';

@Controller('notifications')
@UseGuards(JwtAuthGuard, RolesGuard, CompanyContextGuard)
export class NotificationsController {
  constructor(private notificationsService: NotificationsService) {}

  private toRecipient(req: Request): NotificationRecipient {
    return {
      userId: req.user!._id,
      role: req.user!.role,
      companyId: req.companyId ?? null,
    };
  }

  @Post()
  @Roles('super-admin', 'admin')
  async createNotification(
    @Body() createNotificationDto: CreateNotificationDto,
    @Req() req: Request,
  ): Promise<NotificationResponseDto> {
    return this.notificationsService.createNotification(
      createNotificationDto,
      req.user!._id,
      req.companyId ?? null,
    );
  }

  @Post('send')
  @Roles('super-admin', 'admin')
  async createAndSendNotification(
    @Body() createNotificationDto: CreateNotificationDto,
    @Req() req: Request,
  ): Promise<NotificationResponseDto> {
    return this.notificationsService.createAndSendNotification(
      createNotificationDto,
      req.user!._id,
      req.companyId ?? null,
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
