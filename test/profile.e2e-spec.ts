import request from 'supertest';
import {
  createE2eApp,
  createUser,
  createCompany,
  E2eContext,
  tokensFor,
} from './e2e-app.js';

describe('Profile update (e2e)', () => {
  let ctx: E2eContext;
  let auth: { Authorization: string };

  const patch = (body: object) =>
    request(ctx.app.getHttpServer())
      .patch('/api/v1/profile/me')
      .set(auth)
      .send(body);
  const profile = async () =>
    (
      (
        await request(ctx.app.getHttpServer())
          .get('/api/v1/profile/me')
          .set(auth)
          .expect(200)
      ).body as { data: Record<string, unknown> }
    ).data;
  const FULL = {
    name: 'Profile User',
    phone: '+11234567890',
    profileImage: 'https://cdn.example.test/me.png',
  };

  beforeAll(async () => {
    ctx = await createE2eApp();
    const company = await createCompany(ctx, 'profile');
    const user = await createUser(ctx, 'profile', 'user', company.id);
    auth = {
      Authorization: `Bearer ${(await tokensFor(ctx, user)).accessToken}`,
    };
  });
  beforeEach(async () => {
    await patch(FULL).expect(200);
  });
  afterAll(async () => {
    await ctx?.app.close();
  });

  it.each(['phone', 'profileImage'] as const)(
    'clears %s with null and leaves the other fields unchanged',
    async (field) => {
      const res = await patch({ [field]: null }).expect(200);

      const expected = { ...FULL, [field]: null };
      expect((res.body as { data: unknown }).data).toMatchObject(expected);
      expect(await profile()).toMatchObject(expected);
    },
  );

  it('leaves omitted fields unchanged', async () => {
    await patch({ name: 'Renamed' }).expect(200);
    expect(await profile()).toMatchObject({ ...FULL, name: 'Renamed' });

    await patch({}).expect(200);
    expect(await profile()).toMatchObject({ ...FULL, name: 'Renamed' });
  });

  it.each(
    ['name', 'phone', 'profileImage'].flatMap((field) =>
      ['', '   ', 12345, true, ['a', 'b'], { a: 1 }, { toString: 1 }].map(
        (value) => [field, value] as const,
      ),
    ),
  )('refuses %s: %j and changes nothing', async (field, value) => {
    await patch({ name: 'Not stored', [field]: value }).expect(400);
    expect(await profile()).toMatchObject(FULL);
  });

  it('refuses null for the name, which every account has', async () => {
    await patch({ name: null, phone: null }).expect(400);
    expect(await profile()).toMatchObject(FULL);
  });

  it('names the empty field in English and Arabic', async () => {
    const english = await patch({ phone: '' }).expect(400);
    expect((english.body as { message: string }).message).toBe(
      'phone should not be empty',
    );
    const arabic = await patch({ phone: '' })
      .set('Accept-Language', 'ar')
      .expect(400);
    expect((arabic.body as { message: string }).message).toBe(
      'يجب ألا يكون phone فارغًا',
    );
  });
});
