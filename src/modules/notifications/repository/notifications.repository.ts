import { BadRequestException, Injectable } from '@nestjs/common';
import { t } from '@nestjs/i18n';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository, SelectQueryBuilder } from 'typeorm';
import { Notification } from '../entities/notification.entity.js';
import { NotificationRead } from '../entities/notification-read.entity.js';
import { NotificationTargetUser } from '../entities/notification-target-user.entity.js';
import { NotificationTargetRole } from '../entities/notification-target-role.entity.js';
import { User } from '../../identity/entities/user.entity.js';
import { Company } from '../../identity/entities/company.entity.js';
import { BaseRepository } from '../../../shared/database/base.repository.js';
import { PaginatedResponseDto } from '../../../common/dto/paginated-response.dto.js';
import { NotificationResponseDto } from '../dto/notification-response.dto.js';
import { NotificationRecipient } from '../interfaces/notification-recipient.interface.js';
import type { UserRole } from '../../../common/constants/index.js';

export interface NotificationTargets {
  toUser: string[];
  toRole: UserRole[];
}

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

  /**
   * Saves a notification with its targets. Users that don't exist, or are outside the
   * notification's company when it has one, are left out.
   */
  async createWithTargets(
    data: Partial<Notification>,
    targets: NotificationTargets,
    inTransaction?: (
      manager: EntityManager,
      notification: Notification,
    ) => unknown,
  ): Promise<Notification> {
    return this.repository.manager.transaction(async (manager) => {
      const notification = await manager.save(
        manager.create(Notification, data),
      );

      const users =
        targets.toUser.length === 0
          ? []
          : await manager.find(User, {
              where: {
                id: In(targets.toUser),
                ...(data.companyId ? { companyId: data.companyId } : {}),
              },
              select: { id: true },
            });
      notification.toUser = users.map((user) => user.id);
      notification.toRole = [...new Set(targets.toRole)];

      if (notification.toUser.length > 0) {
        await manager.insert(
          NotificationTargetUser,
          notification.toUser.map((userId) => ({
            notificationId: notification.id,
            userId,
          })),
        );
      }
      if (notification.toRole.length > 0) {
        await manager.insert(
          NotificationTargetRole,
          notification.toRole.map((role) => ({
            notificationId: notification.id,
            role,
          })),
        );
      }

      await inTransaction?.(manager, notification);
      return notification;
    });
  }

  companyExists(id: string): Promise<boolean> {
    return this.repository.manager.existsBy(Company, { id });
  }

  async findWithTargets(id: string): Promise<Notification | null> {
    const notification = await this.findOne(id);
    if (notification) {
      await this.attachTargets([notification]);
    }
    return notification;
  }

  private async attachTargets(
    items: { id: string; toUser?: string[]; toRole?: string[] }[],
  ): Promise<void> {
    if (items.length === 0) {
      return;
    }
    const ids = items.map((item) => item.id);
    const manager = this.repository.manager;
    const [users, roles] = await Promise.all([
      manager.find(NotificationTargetUser, {
        where: { notificationId: In(ids) },
      }),
      manager.find(NotificationTargetRole, {
        where: { notificationId: In(ids) },
      }),
    ]);
    for (const item of items) {
      item.toUser = users
        .filter((target) => target.notificationId === item.id)
        .map((target) => target.userId);
      item.toRole = roles
        .filter((target) => target.notificationId === item.id)
        .map((target) => target.role);
    }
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
      `(EXISTS (SELECT 1 FROM notification_target_users tu WHERE tu.notification_id = notification.id AND tu.user_id = :readerId)
        OR (notification.companyId = :companyId AND EXISTS (SELECT 1 FROM notification_target_roles tr WHERE tr.notification_id = notification.id AND tr.role = :role)))`,
      {
        role: recipient.role,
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
    await this.attachTargets(result.data);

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

    await this.attachTargets([notification]);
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
