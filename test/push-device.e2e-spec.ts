import request from 'supertest';
import { User } from '../src/modules/identity/entities/user.entity.js';
import { Company } from '../src/modules/identity/entities/company.entity.js';
import { UsersRepository } from '../src/modules/identity/users/repository/users.repository.js';
import { CacheService } from '../src/shared/cache/cache.service.js';
import {
  createCompany,
  createE2eApp,
  createUser,
  E2eContext,
  fcmTokensOf,
  resetRateLimits,
  tokensFor,
} from './e2e-app.js';

describe('Push device registration (e2e)', () => {
  let ctx: E2eContext;
  let company: Company;
  let seq = 0;

  const http = () => request(ctx.app.getHttpServer());
  const signedIn = async () => {
    const user = await createUser(ctx, `push-${++seq}`, 'user', company.id);
    return { user, token: (await tokensFor(ctx, user)).accessToken };
  };
  const register = (accessToken: string, fcmToken: unknown) =>
    http()
      .put('/api/v1/profile/me/push-device')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ fcmToken });
  const logOut = (accessToken: string) =>
    http()
      .post('/api/v1/auth/log-out')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(201);

  beforeAll(async () => {
    ctx = await createE2eApp();
    company = await createCompany(ctx, 'push-device');
  });
  beforeEach(() => resetRateLimits(ctx.app.get(CacheService)));
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await ctx?.app.close();
  });

  it('registers the device again after a password change removed it, without a new log-in', async () => {
    const { user, token } = await signedIn();
    await register(token, 'phone-1').expect(200);
    const changed = await http()
      .patch('/api/v1/update-password')
      .set('Authorization', `Bearer ${token}`)
      .send({
        currentPassword: 'Passw0rd',
        newPassword: 'Changed-Pass1',
        newPasswordConfirm: 'Changed-Pass1',
      })
      .expect(200);
    expect(await fcmTokensOf(ctx, user.id)).toEqual([]);

    const res = await register(
      (changed.body as { accessToken: string }).accessToken,
      'phone-1',
    ).expect(200);

    expect(res.body).toEqual({
      status: 'success',
      message: 'Push device registered successfully',
    });
    expect(await fcmTokensOf(ctx, user.id)).toEqual(['phone-1']);
  });

  it('gives the same result when repeated, one at a time or all at once', async () => {
    const { user, token } = await signedIn();
    await register(token, 'phone-2').expect(200);
    await register(token, 'phone-2').expect(200);
    const results = await Promise.all(
      Array.from({ length: 5 }, () => register(token, 'phone-2')),
    );

    expect(results.map((res) => res.status)).toEqual([200, 200, 200, 200, 200]);
    expect(await fcmTokensOf(ctx, user.id)).toEqual(['phone-2']);
  });

  it('moves a device to the account that registered it last', async () => {
    const first = await signedIn();
    const second = await signedIn();
    await register(first.token, 'shared-phone').expect(200);
    await register(second.token, 'shared-phone').expect(200);

    expect(await fcmTokensOf(ctx, first.user.id)).toEqual([]);
    expect(await fcmTokensOf(ctx, second.user.id)).toEqual(['shared-phone']);
  });

  it('stores nothing when the session ends between the token check and the write', async () => {
    const { user, token } = await signedIn();
    const users = ctx.app.get(UsersRepository);
    for (const repository of new Set([
      users,
      ...[...(ctx.app as unknown as Modules).container.getModules().values()]
        .map((module) => module.providers.get(UsersRepository)?.instance)
        .filter((instance) => instance instanceof UsersRepository),
    ])) {
      const assign = repository.assignFcmToken.bind(repository);
      vi.spyOn(repository, 'assignFcmToken').mockImplementation(
        async (session: User, fcmToken: string) => {
          await logOut(token);
          return assign(session, fcmToken);
        },
      );
    }

    const res = await register(token, 'late-phone').expect(401);

    expect((res.body as { message: string }).message).toBe(
      'Your session has ended. Please log in again.',
    );
    expect(await fcmTokensOf(ctx, user.id)).toEqual([]);
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['null', null],
    ['not a string', { token: 'x' }],
    ['longer than the database can index', 'x'.repeat(3000)],
  ])('refuses a token that is %s', async (_, fcmToken) => {
    const { token } = await signedIn();
    await register(token, fcmToken).expect(400);
  });

  it('refuses an oversized token at log-in too, and takes an empty one as none', async () => {
    const { user } = await signedIn();
    const logIn = (fcmToken: string) =>
      http()
        .post('/api/v1/auth/log-in')
        .send({ email: user.email, password: 'Passw0rd', fcmToken });

    await logIn('x'.repeat(3000)).expect(400);
    await logIn('').expect(201);
    expect(await fcmTokensOf(ctx, user.id)).toEqual([]);
  });

  it('allows 10 registrations a minute', async () => {
    const { token } = await signedIn();
    for (let i = 0; i < 10; i++) {
      await register(token, 'phone-3').expect(200);
    }
    const blocked = await register(token, 'phone-3').expect(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  });
});

interface Modules {
  container: {
    getModules(): Map<
      string,
      { providers: Map<unknown, { instance?: unknown }> }
    >;
  };
}
