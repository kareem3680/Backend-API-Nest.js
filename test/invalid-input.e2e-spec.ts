import request from 'supertest';
import { Company } from '../src/modules/identity/entities/company.entity.js';
import { User } from '../src/modules/identity/entities/user.entity.js';
import {
  createCompany,
  createE2eApp,
  createUser,
  E2eContext,
  superAdminFor,
  tokensFor,
} from './e2e-app.js';

// Input the database would refuse is a 400 that changes nothing, never a 500.
describe('Input the database cannot store (e2e)', () => {
  let ctx: E2eContext;
  let company: Company;
  let user: User;
  let auth: { Authorization: string };

  const send = (method: 'post' | 'patch', path: string, body: object) =>
    request(ctx.app.getHttpServer())
      [method](`/api/v1${path}`)
      .set(auth)
      .send(body);

  beforeAll(async () => {
    ctx = await createE2eApp();
    company = await createCompany(ctx, 'invalid-input');
    user = await createUser(ctx, 'invalid-input', 'user', company.id);
    const root = await superAdminFor(ctx);
    auth = {
      Authorization: `Bearer ${(await tokensFor(ctx, root)).accessToken}`,
    };
  });
  afterAll(async () => {
    await ctx?.app.close();
  });

  it.each([
    'name',
    'nameAr',
    'nameEn',
    'email',
    'phone',
    'whatsapp',
    'commercialRegisterNumber',
    'country',
    'politicalManager',
    'taxNumber',
    'legalEntityName',
    'city',
    'legalState',
  ])('refuses null for the required company field %s', async (field) => {
    await send('patch', `/companies/${company.id}`, { [field]: null }).expect(
      400,
    );
  });

  it('still clears an optional company field with null', async () => {
    await send('patch', `/companies/${company.id}`, {
      activityType: 'Trade',
    }).expect(200);
    const res = await send('patch', `/companies/${company.id}`, {
      activityType: null,
    }).expect(200);
    expect(
      (res.body as { data: { activityType: unknown } }).data.activityType,
    ).toBeNull();
  });

  it.each(['module', 'importance'])(
    'refuses null for the notification field %s',
    async (field) => {
      await send('post', '/notifications', {
        title: 'T',
        message: 'M',
        toUser: [user.id],
        [field]: null,
      }).expect(400);
    },
  );

  it('refuses a NUL character in stored text and in a search', async () => {
    const res = await send('patch', `/companies/${company.id}`, {
      city: 'Cai\u0000ro',
    }).expect(400);
    expect((res.body as { message: string }).message).toBe('Bad Request');

    await request(ctx.app.getHttpServer())
      .get('/api/v1/admin-dashboard?keyword=a%00b')
      .set(auth)
      .expect(400);
  });

  it('stores the position sent with a role update', async () => {
    const update = (body: object) =>
      send('patch', `/admin-dashboard/${user.id}`, body).expect(200);
    const positionOf = (res: request.Response) =>
      (res.body as { data: { position: string | null } }).data.position;

    expect(
      positionOf(await update({ role: 'user', position: 'Accountant' })),
    ).toBe('Accountant');
    expect(positionOf(await update({ role: 'user' }))).toBe('Accountant');
  });

  describe('list queries', () => {
    const get = (path: string) =>
      request(ctx.app.getHttpServer()).get(`/api/v1${path}`).set(auth);

    it.each(['/companies', '/admin-dashboard'])(
      'keeps a filter on __proto__ out of every other object: %s',
      async (path) => {
        const res = await get(`${path}?filters[__proto__][eq]=polluted`).expect(
          400,
        );
        expect((res.body as { message: string }).message).toBe(
          'Invalid field: __proto__',
        );
        expect(({} as Record<string, unknown>).eq).toBeUndefined();
      },
    );

    it.each([
      '/companies?sort=name&sort=id',
      '/companies?fields=name&fields=id',
      '/companies?keyword=a&keyword=b',
      '/companies?page=99999999999999999999',
      '/admin-dashboard?page=99999999999999999999',
      '/notifications?page=99999999999999999999',
      '/outbox/dead-letters?page=9999999999999999',
    ])('refuses %s', async (path) => {
      await get(path).expect(400);
    });

    it('answers an empty page far past the last one', async () => {
      const res = await get('/companies?page=1000000000&limit=100').expect(200);
      expect((res.body as { data: { results: number } }).data.results).toBe(0);
    });
  });
});
