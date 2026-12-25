import { randomUUID } from 'crypto';
import request from 'supertest';
import {
  createE2eApp,
  E2eContext,
  tokensFor,
  waitFor,
  superAdminFor,
} from './e2e-app.js';

describe('Dead letters (e2e)', () => {
  let ctx: E2eContext;
  let token: string;
  const id = randomUUID();
  const CREATED_AT = Date.now() - 2000;
  const ATTEMPT_AT = CREATED_AT + 1000;
  const FAILED_AT = CREATED_AT + 2000;
  const api = (path: string) => `/api/v1/outbox/dead-letters${path}`;
  const call = (method: 'get' | 'post', path: string) =>
    request(ctx.app.getHttpServer())
      [method](api(path))
      .set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    ctx = await createE2eApp();
    const root = await superAdminFor(ctx);
    token = (await tokensFor(ctx, root)).accessToken;
    // A welcome email for a user that no longer exists: requeued, the consumer skips it.
    await ctx.dataSource.query(
      `INSERT INTO nest_outbox.dead_letters
         (id, seq, topic, payload, headers, key, created_at, attempts, last_error, history, reason, failed_at)
       VALUES ($1, 0, 'user.created', $2, '{}', NULL, $3, 20, 'Email not sent: MailError 421', $4, 'exhausted', $5)`,
      [
        id,
        JSON.stringify({ userId: randomUUID() }),
        CREATED_AT,
        JSON.stringify([{ attempt: 1, at: ATTEMPT_AT, error: 'MailError' }]),
        FAILED_AT,
      ],
    );
  });

  afterAll(async () => {
    await ctx.dataSource.query(
      `DELETE FROM nest_outbox.dead_letters WHERE id = $1`,
      [id],
    );
    await ctx?.app.close();
  });

  it('lists dead letters by topic, newest first, a page at a time', async () => {
    const res = await call('get', '?topic=user.created&limit=1').expect(200);

    expect(res.body.data).toEqual([
      expect.objectContaining({
        id,
        topic: 'user.created',
        reason: 'exhausted',
        lastError: 'Email not sent: MailError 421',
      }),
    ]);

    const empty = await call('get', '?topic=no.such.topic').expect(200);
    expect(empty.body.data).toEqual([]);
  });

  it('gives every time as ISO 8601 UTC, in the list and alone', async () => {
    const times = {
      createdAt: new Date(CREATED_AT).toISOString(),
      failedAt: new Date(FAILED_AT).toISOString(),
      history: [
        {
          attempt: 1,
          at: new Date(ATTEMPT_AT).toISOString(),
          error: 'MailError',
        },
      ],
    };
    const listed = await call('get', '?topic=user.created&limit=1').expect(200);
    expect(listed.body.data[0]).toMatchObject(times);
    const single = await call('get', `/${id}`).expect(200);
    expect(single.body.data).toMatchObject(times);
  });

  it('pages over dead letters that failed at the same time without repeating one', async () => {
    const topic = `ties-${id}`;
    const ids = Array.from({ length: 9 }, () => randomUUID());
    try {
      for (const tied of ids) {
        await ctx.dataSource.query(
          `INSERT INTO nest_outbox.dead_letters
             (id, seq, topic, payload, headers, key, created_at, attempts, last_error, history, reason, failed_at)
           VALUES ($1, 0, $2, '{}', '{}', NULL, 1, 1, 'x', '[]', 'exhausted', 1)`,
          [tied, topic],
        );
      }
      const seen: string[] = [];
      for (const page of [1, 2, 3]) {
        const res = await call(
          'get',
          `?topic=${topic}&limit=3&page=${page}`,
        ).expect(200);
        seen.push(...(res.body.data as { id: string }[]).map((d) => d.id));
      }
      expect(seen).toEqual(ids.sort().reverse());
    } finally {
      await ctx.dataSource.query(
        `DELETE FROM nest_outbox.dead_letters WHERE topic = $1`,
        [topic],
      );
    }
  });

  it('refuses unknown query fields and out-of-range pages', async () => {
    await call('get', '?limit=101').expect(400);
    await call('get', '?page=0').expect(400);
    await call('get', '?status=x').expect(400);
  });

  it('answers 404 for an unknown dead letter', async () => {
    await call('get', `/${randomUUID()}`).expect(404);
    await call('post', `/${randomUUID()}/requeue`).expect(404);
  });

  it('requeues a dead letter, which the relay then delivers', async () => {
    await call('get', `/${id}`).expect(200);

    const res = await call('post', `/${id}/requeue`).expect(200);
    expect(res.body.data).toEqual({ requeued: 1 });

    await call('get', `/${id}`).expect(404);
    await waitFor(async () => {
      const pending: unknown[] = await ctx.dataSource.query(
        `SELECT 1 FROM nest_outbox.messages WHERE id = $1`,
        [id],
      );
      return pending.length === 0 ? true : undefined;
    });
  });
});
