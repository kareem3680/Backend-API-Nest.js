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

  it('selects only requested columns plus id', () => {
    const sql = buildSql({ fields: 'name,email' });

    expect(sql).toMatch(
      /^SELECT "user"\."id" AS "user_id", "user"\."name" AS "user_name", "user"\."email" AS "user_email" FROM/,
    );
  });

  it('caps the page size', async () => {
    const qb = dataSource.getRepository(User).createQueryBuilder('user');
    const features = ApiFeatures.fromRequest(qb, { limit: '100000' });
    features.build();
    vi.spyOn(qb, 'getCount').mockResolvedValue(0);

    await features.paginate();

    expect(features.getPaginationResult()?.limit).toBe(100);
  });
});
