import request from 'supertest';
import { createE2eApp, E2eContext } from './e2e-app.js';

describe('Rate limits (e2e)', () => {
  let ctx: E2eContext;

  const api = (path: string) => `/api/v1${path}`;
  const server = () => ctx.app.getHttpServer();
  let clientCount = 0;
  // Each test is its own client: the app trusts one proxy hop, so the throttler keys on X-Forwarded-For.
  const newClient = () => ({ 'X-Forwarded-For': `203.0.113.${++clientCount}` });

  beforeAll(async () => {
    ctx = await createE2eApp();
  });

  afterAll(async () => {
    await ctx?.app.close();
  });

  it('allows 10 log-in attempts a minute, then answers 429 with Retry-After', async () => {
    const client = newClient();
    const attempt = () =>
      request(server())
        .post(api('/auth/log-in'))
        .set(client)
        .send({ email: 'nobody@user.test', password: 'Wrong-passw0rd' });

    for (let i = 0; i < 10; i++) {
      await attempt().expect(401);
    }
    const blocked = await attempt().expect(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('allows 5 password-reset requests a minute', async () => {
    const client = newClient();
    const sendCode = () =>
      request(server())
        .post(api('/forget-password/send-reset-code'))
        .set(client)
        .send({ email: 'nobody@user.test' });

    for (let i = 0; i < 5; i++) {
      await sendCode().expect(201);
    }
    await sendCode().expect(429);
    expect(ctx.mailbox.mails).toHaveLength(0);
  });

  it('counts each client address separately', async () => {
    const first = newClient();
    for (let i = 0; i < 5; i++) {
      await request(server())
        .post(api('/forget-password/verify-reset-code'))
        .set(first)
        .send({ email: 'nobody@user.test', resetCode: '000000' });
    }
    await request(server())
      .post(api('/forget-password/verify-reset-code'))
      .set(first)
      .send({ email: 'nobody@user.test', resetCode: '000000' })
      .expect(429);

    const res = await request(server())
      .post(api('/forget-password/verify-reset-code'))
      .set(newClient())
      .send({ email: 'nobody@user.test', resetCode: '000000' });
    expect(res.status).not.toBe(429);
  });

  it('never throttles the health probes', async () => {
    const client = newClient();
    for (let i = 0; i < 120; i++) {
      await request(server()).get('/health').set(client).expect(200);
    }
    await request(server()).get('/ready').set(client).expect(200);
  });
});

describe('Global rate limit from the environment (e2e)', () => {
  let ctx: E2eContext;

  beforeAll(async () => {
    process.env.THROTTLE_TTL = '1000';
    process.env.THROTTLE_LIMIT = '3';
    ctx = await createE2eApp();
  });

  afterAll(async () => {
    delete process.env.THROTTLE_TTL;
    delete process.env.THROTTLE_LIMIT;
    await ctx?.app.close();
  });

  it('lets a client in again once the window has passed', async () => {
    const welcome = () => request(ctx.app.getHttpServer()).get('/api/v1');

    for (let i = 0; i < 3; i++) {
      await welcome().expect(200);
    }
    const blocked = await welcome().expect(429);
    expect(Number(blocked.headers['retry-after'])).toBeLessThanOrEqual(1);

    await new Promise((resolve) => setTimeout(resolve, 1100));
    await welcome().expect(200);
  });
});

describe('Rate limit without a trusted proxy (e2e)', () => {
  let ctx: E2eContext;

  beforeAll(async () => {
    process.env.TRUST_PROXY = 'false';
    ctx = await createE2eApp();
  });

  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    await ctx?.app.close();
  });

  it('ignores X-Forwarded-For, so a forged address gets no fresh limit', async () => {
    const sendCode = (n: number) =>
      request(ctx.app.getHttpServer())
        .post('/api/v1/forget-password/send-reset-code')
        .set({ 'X-Forwarded-For': `198.51.100.${n}` })
        .send({ email: 'nobody@user.test' });

    for (let i = 0; i < 5; i++) {
      await sendCode(i).expect(201);
    }
    await sendCode(99).expect(429);
  });
});
