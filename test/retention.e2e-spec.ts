import request from 'supertest';
import { In } from 'typeorm';
import { Notification } from '../src/modules/notifications/entities/notification.entity.js';
import { NotificationRead } from '../src/modules/notifications/entities/notification-read.entity.js';
import { NotificationRetentionJob } from '../src/modules/notifications/jobs/notification-retention.job.js';
import { OutboxHousekeepingJob } from '../src/shared/outbox/outbox-housekeeping.job.js';
import {
  createCompany,
  createE2eApp,
  createUser,
  E2eContext,
  tokensFor,
} from './e2e-app.js';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('Retention (e2e)', () => {
  let ctx: E2eContext;

  beforeAll(async () => {
    ctx = await createE2eApp();
  });

  afterAll(async () => {
    await ctx?.app.close();
  });

  const insertNotifications = async (
    count: number,
    ageDays: number,
    title: string,
  ): Promise<string[]> => {
    const rows: { id: string }[] = await ctx.dataSource.query(
      `INSERT INTO notifications (title, message, created_at, updated_at)
       SELECT $1, 'm', now() - make_interval(days => $2), now()
       FROM generate_series(1, $3)
       RETURNING id`,
      [title, ageDays, count],
    );
    return rows.map((row) => row.id);
  };

  it('deletes notifications older than 90 days in batches, with their read state', async () => {
    const reader = await createUser(ctx, 'retention-reader', 'user', null);
    const old = await insertNotifications(1005, 91, 'retention-old');
    const recent = await insertNotifications(3, 89, 'retention-recent');
    await ctx.dataSource.getRepository(NotificationRead).insert(
      [old[0], recent[0]].map((id) => ({
        notificationId: id,
        userId: reader.id,
      })),
    );

    const deleted = await ctx.app
      .get(NotificationRetentionJob)
      .purgeOldNotifications();

    expect(deleted).toBeGreaterThanOrEqual(1005);
    const notifications = ctx.dataSource.getRepository(Notification);
    await expect(notifications.countBy({ id: In(old) })).resolves.toBe(0);
    await expect(notifications.countBy({ id: In(recent) })).resolves.toBe(3);
    const reads = await ctx.dataSource
      .getRepository(NotificationRead)
      .findBy({ userId: reader.id });
    expect(reads.map((read) => read.notificationId)).toEqual([recent[0]]);
  });

  it('drops cached notification lists and counts after deleting', async () => {
    const company = await createCompany(ctx, 'retention-cached');
    const reader = await createUser(
      ctx,
      'retention-cached',
      'user',
      company.id,
    );
    const { accessToken } = await tokensFor(ctx, reader);
    const [id] = await insertNotifications(1, 1, 'retention-cached');
    await ctx.dataSource.query(
      `INSERT INTO notification_target_users (notification_id, user_id) VALUES ($1, $2)`,
      [id, reader.id],
    );
    const listIds = async () => {
      const res = await request(ctx.app.getHttpServer())
        .get('/api/v1/notifications')
        .set({ Authorization: `Bearer ${accessToken}` })
        .expect(200);
      return (res.body as { data: { data: { id: string }[] } }).data.data.map(
        (notification) => notification.id,
      );
    };
    expect(await listIds()).toEqual([id]);

    await ctx.dataSource.query(
      `UPDATE notifications SET created_at = now() - interval '91 days' WHERE id = $1`,
      [id],
    );
    await ctx.app.get(NotificationRetentionJob).purgeOldNotifications();

    expect(await listIds()).toEqual([]);
  });

  it('skips a run while another one holds the lock', async () => {
    await insertNotifications(2500, 120, 'retention-overlap');
    const job = ctx.app.get(NotificationRetentionJob);

    const [first, second] = await Promise.all([
      job.purgeOldNotifications(),
      job.purgeOldNotifications(),
    ]);

    expect(
      [first, second].filter((result) => result === undefined),
    ).toHaveLength(1);
  });

  it('prunes old inbox entries and dead letters only', async () => {
    const now = Date.now();
    const tag = `housekeeping-${now}`;
    await ctx.dataSource.query(
      `INSERT INTO nest_outbox.inbox (consumer, message_id, processed_at) VALUES ($1, 'old', $2), ($1, 'new', $3)`,
      [tag, now - 31 * DAY_MS, now],
    );
    await ctx.dataSource.query(
      `INSERT INTO nest_outbox.dead_letters (id, seq, topic, payload, headers, created_at, attempts, history, reason, failed_at)
       VALUES ($1, 1, $3, '{}', '{}', $4, 1, '[]', 'test', $4), ($2, 2, $3, '{}', '{}', $5, 1, '[]', 'test', $5)`,
      [`${tag}-old`, `${tag}-new`, tag, now - 15 * DAY_MS, now],
    );

    const pruned = await ctx.app.get(OutboxHousekeepingJob).prune();

    expect(pruned).toMatchObject({
      inbox: expect.any(Number) as number,
      deadLetters: expect.any(Number) as number,
    });
    const inbox: { message_id: string }[] = await ctx.dataSource.query(
      `SELECT message_id FROM nest_outbox.inbox WHERE consumer = $1`,
      [tag],
    );
    expect(inbox.map((row) => row.message_id)).toEqual(['new']);
    const deadLetters: { id: string }[] = await ctx.dataSource.query(
      `SELECT id FROM nest_outbox.dead_letters WHERE topic = $1`,
      [tag],
    );
    expect(deadLetters.map((row) => row.id)).toEqual([`${tag}-new`]);
  });
});
