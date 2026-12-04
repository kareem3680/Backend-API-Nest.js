import request from 'supertest';
import {
  createCompany,
  createE2eApp,
  createUser,
  E2eContext,
  tokensFor,
} from './e2e-app.js';

// Two instances share one Redis: a write on one must refresh what the other serves from cache.
describe('Cache shared between instances (e2e)', () => {
  let first: E2eContext;
  let second: E2eContext;

  const api = (path: string) => `/api/v1${path}`;
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    first = await createE2eApp();
    second = await createE2eApp();
  });

  afterAll(async () => {
    await first?.app.close();
    await second?.app.close();
  });

  it('serves a notification sent through the other instance', async () => {
    const company = await createCompany(first, 'shared-cache');
    const reader = await createUser(first, 'shared-reader', 'user', company.id);
    const sender = await createUser(first, 'shared-root', 'super-admin', null);
    const readerToken = (await tokensFor(first, reader)).accessToken;
    const senderToken = (await tokensFor(second, sender)).accessToken;

    const unreadOnFirst = async () => {
      const res = await request(first.app.getHttpServer())
        .get(api('/notifications/unread/count'))
        .set(bearer(readerToken))
        .expect(200);
      return (res.body as { data: { count: number } }).data.count;
    };

    expect(await unreadOnFirst()).toBe(0);

    await request(second.app.getHttpServer())
      .post(api('/notifications/send'))
      .set(bearer(senderToken))
      .send({ title: 'Hello', message: 'World', toUser: [reader.id] })
      .expect(201);

    expect(await unreadOnFirst()).toBe(1);
  });
});
