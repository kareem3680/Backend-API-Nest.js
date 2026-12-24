import { EntityMetadata, QueryFailedError } from 'typeorm';
import { violatedUniqueProperty } from './unique-violation.util.js';

const metadata = {
  tableName: 'users',
  columns: [
    { databaseName: 'email', propertyName: 'email' },
    { databaseName: 'company_id', propertyName: 'companyId' },
  ],
  uniques: [
    {
      name: 'UQ_email',
      columns: [{ propertyName: 'email' }],
    },
  ],
  indices: [],
} as unknown as EntityMetadata;

const violation = (constraint: string, code = '23505') =>
  new QueryFailedError(
    'INSERT',
    [],
    Object.assign(new Error('duplicate'), {
      code,
      constraint,
    }),
  );

describe('violatedUniqueProperty', () => {
  it('maps a unique constraint to its property', () => {
    expect(violatedUniqueProperty(violation('UQ_email'), metadata)).toBe(
      'email',
    );
  });

  it('maps an index on lower(column), named <table>_<column>_lower_idx', () => {
    expect(
      violatedUniqueProperty(violation('users_email_lower_idx'), metadata),
    ).toBe('email');
  });

  it('maps nothing else', () => {
    expect(
      violatedUniqueProperty(violation('companies_email_lower_idx'), metadata),
    ).toBeUndefined();
    expect(
      violatedUniqueProperty(violation('UQ_email', '23503'), metadata),
    ).toBeUndefined();
    expect(violatedUniqueProperty(new Error('x'), metadata)).toBeUndefined();
  });
});
