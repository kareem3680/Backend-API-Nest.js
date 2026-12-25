import request from 'supertest';
import { User } from '../src/modules/identity/entities/user.entity.js';
import { Company } from '../src/modules/identity/entities/company.entity.js';
import {
  createCompany,
  createE2eApp,
  createUser,
  E2eContext,
  superAdminFor,
  tokensFor,
} from './e2e-app.js';

// List filters on GET /companies/{id}/users and GET /admin-dashboard: `in` and `nin` take
// comma-separated values, every value is checked against its column, and a filter never
// reaches past the company a list is scoped to.
describe('List filters (e2e)', () => {
  let ctx: E2eContext;
  let rootToken: string;
  let companyA: Company;
  let companyB: Company;
  let userA1: User;
  let userA2: User;
  let userB1: User;

  type Listed = { data: { data: { id: string }[] } };
  const queryOf = (pairs: [string, string][]) =>
    pairs
      .map(
        ([key, value]) =>
          `${encodeURIComponent(key)}=${encodeURIComponent(value)}`,
      )
      .join('&');
  const list = (path: string, pairs: [string, string][], language = 'en') =>
    request(ctx.app.getHttpServer())
      .get(`/api/v1${path}?${queryOf(pairs)}`)
      .set({
        Authorization: `Bearer ${rootToken}`,
        'Accept-Language': language,
      });
  const idsOf = (body: unknown) =>
    (body as Listed).data.data.map((user) => user.id).sort();

  beforeAll(async () => {
    ctx = await createE2eApp();
    rootToken = (await tokensFor(ctx, await superAdminFor(ctx))).accessToken;
    companyA = await createCompany(ctx, 'filters-a');
    companyB = await createCompany(ctx, 'filters-b');
    userA1 = await createUser(ctx, 'filters-a1', 'user', companyA.id);
    userA2 = await createUser(ctx, 'filters-a2', 'user', companyA.id);
    userB1 = await createUser(ctx, 'filters-b1', 'user', companyB.id);
  });

  afterAll(async () => {
    await ctx?.app.close();
  });

  describe('in and nin', () => {
    it('filters with in', async () => {
      const res = await list(`/companies/${companyA.id}/users`, [
        ['filters[id][in]', ` ${userA1.id} , ${userA2.id}`],
      ]).expect(200);

      expect(idsOf(res.body)).toEqual([userA1.id, userA2.id].sort());
    });

    it('filters with nin', async () => {
      const res = await list(`/companies/${companyA.id}/users`, [
        ['filters[id][nin]', userA1.id],
      ]).expect(200);

      expect(idsOf(res.body)).toEqual([userA2.id]);
    });

    it('works on the global users list', async () => {
      const res = await list('/admin-dashboard', [
        ['filters[companyId][in]', `${companyA.id},${companyB.id}`],
        ['filters[role][in]', 'user'],
        ['limit', '100'],
      ]).expect(200);

      expect(idsOf(res.body)).toEqual([userA1.id, userA2.id, userB1.id].sort());
    });
  });

  describe('company scope', () => {
    it("never returns another company's users through in on companyId", async () => {
      const res = await list(`/companies/${companyA.id}/users`, [
        ['filters[companyId][in]', `${companyA.id},${companyB.id}`],
      ]).expect(200);

      expect(idsOf(res.body)).toEqual([userA1.id, userA2.id].sort());
    });

    it("never returns another company's users through in on id", async () => {
      const res = await list(`/companies/${companyA.id}/users`, [
        ['filters[id][in]', `${userB1.id},${userA1.id}`],
      ]).expect(200);

      expect(idsOf(res.body)).toEqual([userA1.id]);
    });

    it("never returns another company's users through nin", async () => {
      const res = await list(`/companies/${companyA.id}/users`, [
        ['filters[companyId][nin]', companyA.id],
      ]).expect(200);

      expect(idsOf(res.body)).toEqual([]);
    });
  });

  describe('refused filters', () => {
    const path = () => `/companies/${companyA.id}/users`;

    it.each([
      ['an empty list', [['filters[id][in]', '']]],
      ['an empty item', [['filters[role][in]', 'user,,admin']]],
      [
        '51 values',
        [
          [
            'filters[jobId][in]',
            Array.from({ length: 51 }, (_, i) => i).join(','),
          ],
        ],
      ],
      ['an invalid UUID', [['filters[id][in]', 'not-a-uuid']]],
      ['an invalid enum', [['filters[role][nin]', 'user,boss']]],
      ['an invalid number', [['filters[jobId][gte]', 'abc']]],
      ['an integer out of range', [['filters[jobId][eq]', '99999999999']]],
      ['an invalid date', [['filters[hireDate][lt]', 'yesterday-ish']]],
      ['an invalid boolean', [['active', 'maybe']]],
      ['an invalid UUID in eq', [['filters[companyId][eq]', 'abc']]],
    ] as [string, [string, string][]][])(
      'answers 400, not 500, for %s',
      async (_label, pairs) => {
        const res = await list(path(), pairs).expect(400);
        expect((res.body as { status: string }).status).toBe('fail');
      },
    );

    it('names the supported operators for an unknown one, in English and Arabic', async () => {
      const en = await list(path(), [['filters[jobId][like]', '1']]).expect(
        400,
      );
      expect((en.body as { message: string }).message).toBe(
        'Invalid operator: like. Supported operators: gte, gt, lte, lt, eq, ne, in, nin',
      );

      const ar = await list(
        path(),
        [['filters[jobId][like]', '1']],
        'ar',
      ).expect(400);
      expect((ar.body as { message: string }).message).toBe(
        'عامل غير صالح: like. العوامل المدعومة: gte, gt, lte, lt, eq, ne, in, nin',
      );
    });

    it.each([
      ['gte', '1', '2'],
      ['in', '1,2', '3'],
    ])(
      'refuses a repeated %s operator, in English and Arabic',
      async (operator, first, second) => {
        const pairs: [string, string][] = [
          [`filters[jobId][${operator}]`, first],
          [`filters[jobId][${operator}]`, second],
        ];

        const en = await list(path(), pairs).expect(400);
        expect((en.body as { message: string }).message).toBe(
          `The ${operator} filter on jobId is repeated: send each operator once`,
        );
        const ar = await list(path(), pairs, 'ar').expect(400);
        expect((ar.body as { message: string }).message).toBe(
          `الفلتر ${operator} على الحقل jobId مكرر: أرسل كل عامل مرة واحدة`,
        );
      },
    );
  });

  describe('date range', () => {
    const paths = () => [
      '/companies',
      `/companies/${companyA.id}/users`,
      '/admin-dashboard',
    ];
    const messageOf = (body: unknown) => (body as { message: string }).message;

    it('filters on the creation date', async () => {
      for (const path of paths()) {
        const res = await list(path, [
          ['from', '2000-01-01'],
          ['to', '2999-12-31T23:59:59Z'],
          ['limit', '1'],
        ]).expect(200);
        expect((res.body as Listed).data.data).toHaveLength(1);
      }
    });

    it.each([
      ['from', [['from', 'not-a-date']]],
      ['to', [['to', '2026-13-45']]],
      [
        'from',
        [
          ['from', '2026-01-01'],
          ['from', '2026-02-01'],
        ],
      ],
    ] as [string, [string, string][]][])(
      'answers a translated 400 for an invalid %s',
      async (param, pairs) => {
        for (const path of paths()) {
          const en = await list(path, pairs).expect(400);
          expect(messageOf(en.body)).toBe(`Invalid date for ${param}`);
          const ar = await list(path, pairs, 'ar').expect(400);
          expect(messageOf(ar.body)).toBe(`تاريخ غير صالح في ${param}`);
        }
      },
    );

    it('refuses from after to, on every list', async () => {
      const pairs: [string, string][] = [
        ['from', '2026-06-02'],
        ['to', '2026-06-01'],
      ];
      for (const path of [...paths(), '/notifications']) {
        const en = await list(path, pairs).expect(400);
        expect(messageOf(en.body)).toBe('from must not be after to');
        const ar = await list(path, pairs, 'ar').expect(400);
        expect(messageOf(ar.body)).toBe('يجب ألا يكون from بعد to');
      }
    });
  });

  describe('removed query keys', () => {
    it.each(['populate', 'searchFields'])(
      'answers 400 for %s on every list',
      async (key) => {
        for (const path of [
          '/companies',
          `/companies/${companyA.id}/users`,
          '/admin-dashboard',
          '/notifications',
        ]) {
          await list(path, [[key, 'company']]).expect(400);
        }
      },
    );
  });
});
