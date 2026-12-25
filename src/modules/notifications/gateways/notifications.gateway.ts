import { Injectable, ParseUUIDPipe, UseFilters } from '@nestjs/common';
import {
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { NotificationsService } from '../notifications.service.js';
import { NotificationResponseDto } from '../dto/notification-response.dto.js';
import { NotificationPolicy } from '../policies/notification.policy.js';
import { toRecipient } from '../interfaces/notification-recipient.interface.js';
import { SocketExceptionFilter } from '../../../shared/socket/socket-exception.filter.js';
import { SOCKET_EVENTS } from '../../../shared/socket/constants/socket.constants.js';
import { User } from '../../identity/entities/user.entity.js';

/** Client events of notifications, on the same connection as `SocketGateway`. */
@Injectable()
@WebSocketGateway()
@UseFilters(SocketExceptionFilter)
@Can(NotificationPolicy, 'read')
export class NotificationsGateway {
  constructor(private readonly notificationsService: NotificationsService) {}

  /** The HTTP route's operation and result, returned as the event's acknowledgement. */
  @SubscribeMessage(SOCKET_EVENTS.NOTIFICATION_READ)
  async markAsRead(
    @MessageBody('notificationId', ParseUUIDPipe) notificationId: string,
    @CurrentUser() user: User,
  ): Promise<{ status: 'success'; data: NotificationResponseDto }> {
    return {
      status: 'success',
      data: await this.notificationsService.markAsRead(
        notificationId,
        toRecipient(user),
      ),
    };
  }
}
