import { BadRequestException, Injectable } from '@nestjs/common';
import { t } from '@nestjs/i18n';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository, SelectQueryBuilder } from 'typeorm';
import { Notification } from '../entities/notification.entity.js';
import { NotificationRead } from '../entities/notification-read.entity.js';
import { BaseRepository } from '../../../shared/database/base.repository.js';
import { PaginatedResponseDto } from '../../../common/dto/paginated-response.dto.js';
import { NotificationResponseDto } from '../dto/notification-response.dto.js';
import { NotificationRecipient } from '../interfaces/notification-recipient.interface.js';

const READ_BY_RECIPIENT =
  'EXISTS (SELECT 1 FROM notification_reads nr WHERE nr.notification_id = notification.id AND nr.user_id = :readerId)';

@Injectable()
export class NotificationsRepository extends BaseRepository<Notification> {
  constructor(
    @InjectRepository(Notification)
    repository: Repository<Notification>,
    @InjectRepository(NotificationRead)
    private readonly readsRepository: Repository<NotificationRead>,
  ) {
    super(repository);
  }

  async createInTransaction(
    data: Partial<Notification>,
    inTransaction: (
      manager: EntityManager,
      notification: Notification,
    ) => unknown,
  ): Promise<Notification> {
    return this.repository.manager.transaction(async (manager) => {
      const notification = await manager.save(
        manager.create(Notification, data),
      );
      await inTransaction(manager, notification);
      return notification;
    });
  }

  // Read state goes with each notification through ON DELETE CASCADE on notification_reads.
  async deleteOlderThan(days: number, limit: number): Promise<number> {
    const result = await this.repository
      .createQueryBuilder()
      .delete()
      .from(Notification)
      .where(
        'id IN (SELECT id FROM notifications WHERE created_at < now() - make_interval(days => :days) LIMIT :limit)',
        { days, limit },
      )
      .execute();
    return result.affected ?? 0;
  }

  private visibleTo(
    recipient: NotificationRecipient,
  ): SelectQueryBuilder<Notification> {
    return this.createQueryBuilder('notification').where(
      '(notification.toUser @> :toUser::jsonb OR (notification.toRole @> :toRole::jsonb AND notification.companyId = :companyId))',
      {
        toUser: JSON.stringify([recipient.userId]),
        toRole: JSON.stringify([recipient.role]),
        companyId: recipient.companyId,
        readerId: recipient.userId,
      },
    );
  }

  async findUserNotifications(
    query: Record<string, unknown>,
    recipient: NotificationRecipient,
  ): Promise<PaginatedResponseDto<NotificationResponseDto>> {
    const { status, ...rest } = query;
    const queryBuilder = this.visibleTo(recipient);

    if (status === 'read') {
      queryBuilder.andWhere(READ_BY_RECIPIENT);
    } else if (status === 'unread') {
      queryBuilder.andWhere(`NOT ${READ_BY_RECIPIENT}`);
    } else if (status !== undefined) {
      throw new BadRequestException(t('errors.notification.invalidStatus'));
    }

    const result = await this.paginateWithFiltersAndDto(
      queryBuilder,
      rest,
      NotificationResponseDto,
      ['notification.title', 'notification.message'],
    );

    const readIds = await this.findReadIds(
      recipient.userId,
      result.data.map((notification) => notification.id),
    );
    for (const notification of result.data) {
      notification.status = readIds.has(notification.id) ? 'read' : 'unread';
    }

    return result;
  }

  private async findReadIds(
    userId: string,
    notificationIds: string[],
  ): Promise<Set<string>> {
    if (notificationIds.length === 0) {
      return new Set();
    }

    const reads = await this.readsRepository.find({
      where: { userId, notificationId: In(notificationIds) },
      select: { notificationId: true },
    });
    return new Set(reads.map((read) => read.notificationId));
  }

  async findByToUser(userId: string): Promise<Notification[]> {
    return this.repository
      .createQueryBuilder('notification')
      .where('notification.toUser @> :userId::jsonb', {
        userId: JSON.stringify([userId]),
      })
      .orderBy('notification.createdAt', 'DESC')
      .getMany();
  }

  async markAsRead(
    notificationId: string,
    recipient: NotificationRecipient,
  ): Promise<Notification | null> {
    const notification = await this.visibleTo(recipient)
      .andWhere('notification.id = :id', { id: notificationId })
      .getOne();

    if (!notification) {
      return null;
    }

    await this.readsRepository
      .createQueryBuilder()
      .insert()
      .values({ notificationId, userId: recipient.userId })
      .orIgnore()
      .execute();

    notification.status = 'read';
    return notification;
  }

  async markAllAsRead(
    recipient: NotificationRecipient,
  ): Promise<{ modifiedCount: number }> {
    const [unreadSql, parameters] = this.visibleTo(recipient)
      .select('notification.id', 'notification_id')
      .andWhere(`NOT ${READ_BY_RECIPIENT}`)
      .getQueryAndParameters();

    const inserted: unknown[] = await this.readsRepository.query(
      `INSERT INTO notification_reads (notification_id, user_id)
       SELECT unread.notification_id, $${parameters.length + 1}::uuid FROM (${unreadSql}) unread
       ON CONFLICT DO NOTHING
       RETURNING notification_id`,
      [...parameters, recipient.userId],
    );

    return { modifiedCount: inserted.length };
  }

  async countUnread(recipient: NotificationRecipient): Promise<number> {
    return this.visibleTo(recipient)
      .andWhere(`NOT ${READ_BY_RECIPIENT}`)
      .getCount();
  }
}
