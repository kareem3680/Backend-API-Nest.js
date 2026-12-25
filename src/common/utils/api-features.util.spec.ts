import { BadRequestException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ApiFeatures } from './api-features.util.js';
import { User } from '../../modules/identity/entities/user.entity.js';
import { Company } from '../../modules/identity/entities/company.entity.js';

describe('ApiFeatures', () => {
  let dataSource: DataSource;

  beforeAll(async () => {
    dataSource = new DataSource({
      type: 'postgres',
      entities: [User, Company],
    });
    await (
      dataSource as unknown as { buildMetadatas(): Promise<void> }
    ).buildMetadatas();
  });

  const buildSql = (query: Record<string, unknown>): string => {
    const qb = dataSource.getRepository(User).createQueryBuilder('user');
    qb.andWhere('user.companyId = :companyId', { companyId: 'tenant-a' });
    ApiFeatures.fromRequest(qb, query, ['user.name']).build();
    return qb.getQuery();
  };

  it.each([
    ['sort', { sort: 'user.id; SELECT pg_sleep(5) --' }],
    ['sort subquery', { sort: '(CASE WHEN (SELECT 1)=1 THEN user.id END)' }],
    ['fields', { fields: 'id,(SELECT password FROM users LIMIT 1)' }],
    ['filter key', { 'user.company_id IS NOT NULL OR 1': '1' }],
    ['operator filter key', { 'filters[1=1 OR id][eq]': '1' }],
    ['populate', { populate: 'x; DROP TABLE users' }],
  ])('rejects SQL in %s', (_label, query) => {
    expect(() => buildSql(query)).toThrow(BadRequestException);
  });

  it.each([
    ['password', { sort: 'password' }],
    ['changedPasswordAt', { fields: 'changedPasswordAt' }],
    ['changed_password_at', { 'filters[changed_password_at][gte]': '1' }],
  ])('rejects non-queryable column %s', (_label, query) => {
    expect(() => buildSql(query)).toThrow(BadRequestException);
  });

  it('keeps the tenant condition and quotes resolved columns', () => {
    const sql = buildSql({
      sort: '-createdAt,job_id',
      role: 'user',
      'filters[jobId][gte]': '2',
    });

    expect(sql).toContain('"user"."company_id" = :companyId');
    expect(sql).toContain('"user"."role" = :filter_role');
    expect(sql).toContain('"user"."job_id" >= :jobId_gte');
    expect(sql).toContain(
      'ORDER BY "user"."created_at" DESC, "user"."job_id" ASC',
    );
  });

  const parametersOf = (query: Record<string, unknown>) => {
    const qb = dataSource.getRepository(User).createQueryBuilder('user');
    ApiFeatures.fromRequest(qb, query).build();
    return { sql: qb.getQuery(), parameters: qb.getParameters() };
  };
  const ID_A = '11111111-1111-4111-8111-111111111111';
  const ID_B = '22222222-2222-4222-8222-222222222222';

  it('filters with in and nin on trimmed, comma-separated values, as parameters', () => {
    const { sql, parameters } = parametersOf({
      'filters[role][in]': ' user , admin',
      'filters[companyId][nin]': `${ID_A},${ID_B}`,
    });

    expect(sql).toContain('"user"."role" IN (:...role_in)');
    expect(sql).toContain('"user"."company_id" NOT IN (:...companyId_nin)');
    expect(parameters).toMatchObject({
      role_in: ['user', 'admin'],
      companyId_nin: [ID_A, ID_B],
    });
  });

  it('converts each value to its column type', () => {
    const { parameters } = parametersOf({
      'filters[jobId][in]': '1,2',
      'filters[active][eq]': 'true',
      'filters[hireDate][gte]': '2026-01-01',
      phone: '0123',
    });

    expect(parameters.jobId_in).toEqual([1, 2]);
    expect(parameters.active_eq).toBe(true);
    expect(parameters.hireDate_gte).toEqual(new Date('2026-01-01'));
    expect(parameters.filter_phone).toBe('0123');
  });

  it('takes a date without a time as the whole UTC day', () => {
    const start = new Date('2026-04-24T00:00:00.000Z');
    const nextDay = new Date('2026-04-25T00:00:00.000Z');
    const conditionOf = (query: Record<string, unknown>) => {
      const { sql, parameters } = parametersOf(query);
      return [sql.split(' WHERE ')[1].split(' ORDER BY ')[0], parameters];
    };
    const column = '"user"."hire_date"';
    const filter = (operator: string, value = '2026-04-24') =>
      conditionOf({ [`filters[hireDate][${operator}]`]: value });

    expect(filter('gte')).toEqual([
      `${column} >= :hireDate_gte`,
      { hireDate_gte: start },
    ]);
    expect(filter('gt')).toEqual([
      `${column} >= :hireDate_gt`,
      { hireDate_gt: nextDay },
    ]);
    expect(filter('lte')).toEqual([
      `${column} < :hireDate_lte`,
      { hireDate_lte: nextDay },
    ]);
    expect(filter('lt')).toEqual([
      `${column} < :hireDate_lt`,
      { hireDate_lt: start },
    ]);
    expect(filter('lte', '2026-04-24T10:00')).toEqual([
      `${column} <= :hireDate_lte`,
      { hireDate_lte: new Date('2026-04-24T10:00:00.000Z') },
    ]);
    expect(conditionOf({ from: '2026-04-24', to: '2026-04-24' })).toEqual([
      '"user"."created_at" >= :from AND "user"."created_at" < :to',
      { from: start, to: nextDay },
    ]);
  });

  it.each([
    ['an empty list', { 'filters[role][in]': '' }],
    ['a blank list', { 'filters[role][in]': ' ' }],
    ['an empty item', { 'filters[role][in]': 'user,,admin' }],
    ['a trailing comma', { 'filters[role][nin]': 'user,' }],
    [
      '51 values',
      {
        'filters[jobId][in]': Array.from({ length: 51 }, (_, i) => i).join(','),
      },
    ],
  ])('refuses %s', (_label, query) => {
    expect(() => parametersOf(query)).toThrow(BadRequestException);
  });

  it('accepts 50 values', () => {
    const values = Array.from({ length: 50 }, (_, i) => i);
    expect(
      parametersOf({ 'filters[jobId][in]': values.join(',') }).parameters
        .jobId_in,
    ).toEqual(values);
  });

  it.each([
    ['an unknown operator', { 'filters[jobId][like]': '1' }],
    ['a repeated operator', { 'filters[jobId][gte]': ['1', '2'] }],
    ['a repeated in', { 'filters[role][in]': ['user', 'admin'] }],
    ['an invalid enum', { 'filters[role][in]': 'user,boss' }],
    ['an invalid enum in a plain filter', { role: 'boss' }],
    ['an invalid UUID', { 'filters[companyId][eq]': 'abc' }],
    ['an invalid UUID in a list', { 'filters[id][nin]': `${ID_A},abc` }],
    ['an invalid number', { 'filters[jobId][gte]': 'abc' }],
    ['a fractional integer', { 'filters[jobId][eq]': '1.5' }],
    ['an integer out of range', { 'filters[jobId][lt]': '99999999999' }],
    ['an invalid date', { 'filters[hireDate][gte]': 'not-a-date' }],
    ['an invalid boolean', { active: 'maybe' }],
  ])('refuses %s with a 400', (_label, query) => {
    expect(() => parametersOf(query)).toThrow(BadRequestException);
  });

  it('selects only requested columns plus id', () => {
    const sql = buildSql({ fields: 'name,email' });

    expect(sql).toMatch(
      /^SELECT "user"\."id" AS "user_id", "user"\."name" AS "user_name", "user"\."email" AS "user_email" FROM/,
    );
  });

  it.each(
    ['page', 'limit'].flatMap((name) =>
      ['', ' ', '0', '-1', '1.5', '1e1', '0x1', '1 ', 'abc', ['1', '2']].map(
        (value) => [name, value] as const,
      ),
    ),
  )('refuses %s=%j', (name, value) => {
    expect(() => parametersOf({ [name]: value })).toThrow(BadRequestException);
  });

  it('takes a limit from 1 to 100 and refuses more', async () => {
    for (const limit of ['1', '100']) {
      const qb = dataSource.getRepository(User).createQueryBuilder('user');
      vi.spyOn(qb, 'getCount').mockResolvedValue(0);
      const features = ApiFeatures.fromRequest(qb, { limit });

      await features.build().paginate();

      expect(features.getPaginationResult()?.limit).toBe(Number(limit));
    }
    expect(() => parametersOf({ limit: '101' })).toThrow(BadRequestException);
  });

  it.each([
    'filters',
    'filters[jobId]',
    'filters[jobId][]',
    'filters[][eq]',
    'filters[jobId][gte',
    'filters[jobId]gte]',
    'filters[jobId][gte]x',
    'filters[jobId][gte][lt]',
    'xfilters[jobId][gte]',
    'jobId[gte]',
    'jobId]',
  ])('refuses the malformed key %s', (key) => {
    expect(() => parametersOf({ [key]: '1' })).toThrow(BadRequestException);
  });

  it.each([
    'phone',
    'position',
    'role',
    'filters[phone][eq]',
    'filters',
    'searchFields',
    'filters[name][ne]',
    'filters[jobId][gte]',
  ])('refuses an empty value for %s', (key) => {
    for (const value of ['', '  ']) {
      expect(() => parametersOf({ [key]: value })).toThrow(BadRequestException);
    }
  });

  it('breaks ties by id, once, whatever the sort', () => {
    const orderOf = (query: Record<string, unknown>) =>
      parametersOf(query).sql.split(' ORDER BY ')[1];

    expect(orderOf({})).toBe('"user"."created_at" DESC, "user"."id" ASC');
    expect(orderOf({ sort: '-name,role' })).toBe(
      '"user"."name" DESC, "user"."role" ASC, "user"."id" ASC',
    );
    expect(orderOf({ sort: '-id' })).toBe('"user"."id" DESC');
    expect(orderOf({ sort: 'name,-id' })).toBe(
      '"user"."name" ASC, "user"."id" DESC',
    );
  });

  it('escapes the LIKE wildcards of a keyword', () => {
    const qb = dataSource.getRepository(User).createQueryBuilder('user');
    ApiFeatures.fromRequest(qb, { keyword: '50%_\\.*' }, ['user.name']).build();

    expect(qb.getParameters().keyword0).toBe('%50\\%\\_\\\\.*%');
  });
});
