import request from 'supertest';
import { User } from '../src/modules/identity/entities/user.entity.js';
import { Company } from '../src/modules/identity/entities/company.entity.js';
import { CacheService } from '../src/shared/cache/cache.service.js';
import {
  createCompany,
  createE2eApp,
  createUser,
  E2eContext,
  resetRateLimits,
  tokensFor,
} from './e2e-app.js';

const LIMIT = 10;
const BLOCKED = 'Too many failed password attempts. Please try again later.';

describe.each([
  ['Redis', {}],
  ['each instance, without Redis', { REDIS_URL: 'redis://127.0.0.1:1' }],
])('Password guessing, counted in %s (e2e)', (_, env) => {
  let ctx: E2eContext;
  let company: Company;
  let seq = 0;
  // The app trusts one proxy hop, so X-Forwarded-For is the client address.
  const newAddress = () => `203.0.113.${++seq}`;
  const withRedis = !('REDIS_URL' in env);

  const api = (path: string) => `/api/v1${path}`;
  const http = () => request(ctx.app.getHttpServer());

  beforeAll(async () => {
    ctx = await createE2eApp({ ...env, REDIS_CONNECT_TIMEOUT: '300' });
    company = await createCompany(ctx, `attempts-${withRedis}`);
  });
  afterAll(async () => {
    await ctx?.app.close();
  });

  // The per-minute limit of an address would hide this one after 10 calls: it starts again here.
  const forgetAddressLimit = async () => {
    if (withRedis) {
      await ctx.app
        .get(CacheService)
        .evalOrFail(
          "for _, key in ipairs(redis.call('KEYS', ARGV[1])) do redis.call('DEL', key) end",
          [],
          ['dev:throttle:{default:*'],
        );
    }
  };
  const logIn = (email: string, password: string, ip: string) =>
    http()
      .post(api('/auth/log-in'))
      .set('X-Forwarded-For', ip)
      .send({ email, password });
  const account = async (label: string): Promise<User> =>
    createUser(ctx, `${label}-${withRedis}-${++seq}`, 'user', company.id);

  it('limits the current password checks per user, across both routes, for that user only', async () => {
    const user = await account('current');
    const other = await account('current-other');
    const bearerOf = async (who: User) => ({
      Authorization: `Bearer ${(await tokensFor(ctx, who)).accessToken}`,
    });
    const auth = await bearerOf(user);
    const change = (headers: object, currentPassword: string) =>
      http()
        .patch(api('/update-password'))
        .set({ ...headers, 'X-Forwarded-For': newAddress() })
        .send({
          currentPassword,
          newPassword: 'Changed-Pass1',
          newPasswordConfirm: 'Changed-Pass1',
        });
    const changeEmail = (currentPassword: string) =>
      http()
        .post(api('/profile/me/send-email-code'))
        .set({ ...auth, 'X-Forwarded-For': newAddress() })
        .send({ newEmail: 'next@new.test', currentPassword });

    for (let i = 0; i < LIMIT / 2; i++) {
      await change(auth, 'Wrong-Pass1').expect(401);
      await changeEmail('Wrong-Pass1').expect(401);
    }

    for (const blocked of [
      await change(auth, 'Passw0rd').expect(429),
      await changeEmail('Passw0rd').expect(429),
    ]) {
      expect((blocked.body as { message: string }).message).toBe(BLOCKED);
      expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    }
    await change(await bearerOf(other), 'Passw0rd').expect(200);
  });

  if (!withRedis) {
    return;
  }

  it('refuses the 11th attempt, right password included, alike for known and unknown accounts', async () => {
    const user = await account('known');
    const answers: unknown[] = [];

    for (const email of [user.email!, `unknown-${++seq}@user.test`]) {
      const ip = newAddress();
      for (let i = 0; i < LIMIT; i++) {
        await logIn(email, 'Wrong-Pass1', ip).expect(401);
      }
      await forgetAddressLimit();
      const blocked = await logIn(email.toUpperCase(), 'Passw0rd', ip);
      const { message, status } = blocked.body as Record<string, unknown>;
      answers.push({ code: blocked.status, message, status });
      const wait = Number(blocked.headers['retry-after']);
      expect(wait).toBeGreaterThan(890);
      expect(wait).toBeLessThanOrEqual(900);
    }

    expect(answers[0]).toEqual({ code: 429, message: BLOCKED, status: 'fail' });
    expect(answers[1]).toEqual(answers[0]);
  });

  it('leaves the owner free to sign in from another address, and the address free to use another account', async () => {
    const victim = await account('victim');
    const own = await account('own');
    const attacker = newAddress();
    for (let i = 0; i <= LIMIT; i++) {
      await logIn(victim.email!, 'Wrong-Pass1', attacker);
    }
    await forgetAddressLimit();

    await logIn(victim.email!, 'Passw0rd', attacker).expect(429);
    await logIn(victim.email!, 'Passw0rd', newAddress()).expect(201);
    await logIn(own.email!, 'Passw0rd', attacker).expect(201);
  });

  it('starts again after a successful sign-in', async () => {
    const user = await account('cleared');
    const ip = newAddress();
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < LIMIT - 1; i++) {
        await logIn(user.email!, 'Wrong-Pass1', ip).expect(401);
      }
      await logIn(user.email!, 'Passw0rd', ip).expect(201);
      await forgetAddressLimit();
    }
  });

  it('lets no more than 10 of many simultaneous guesses reach the password', async () => {
    const user = await account('parallel');
    const ip = newAddress();
    const statuses: number[] = [];
    for (let batch = 0; batch < 3; batch++) {
      await forgetAddressLimit();
      const results = await Promise.all(
        Array.from({ length: 8 }, () => logIn(user.email!, 'Wrong-Pass1', ip)),
      );
      statuses.push(...results.map((res) => res.status));
    }

    expect(statuses.filter((status) => status === 401)).toHaveLength(LIMIT);
    expect(statuses.filter((status) => status === 429)).toHaveLength(14);
  });

  it('keeps addresses and emails out of the counter names', async () => {
    const user = await account('private');
    const ip = newAddress();
    await logIn(user.email!, 'Wrong-Pass1', ip).expect(401);

    const keys = (await ctx.app
      .get(CacheService)
      .evalOrFail(
        "return redis.call('KEYS', ARGV[1])",
        [],
        ['dev:throttle:{password-attempts:*'],
      )) as string[];

    expect(keys.length).toBeGreaterThan(0);
    expect(keys.join()).not.toMatch(/user\.test|203\.0\.113/);
    await resetRateLimits(ctx.app.get(CacheService));
  });
});
