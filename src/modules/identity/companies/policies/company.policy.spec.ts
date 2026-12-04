import { CompanyPolicy } from './company.policy.js';
import { User } from '../../entities/user.entity.js';

const as = (role: User['role']): User => Object.assign(new User(), { role });

describe('CompanyPolicy', () => {
  const policy = new CompanyPolicy();

  it('lets only the super admin manage companies', () => {
    expect(policy.manage(as('super-admin'))).toBe(true);
    expect(policy.manage(as('admin'))).toBe(false);
    expect(policy.manage(as('user'))).toBe(false);
    expect(policy.manage(null)).toBe(false);
  });
});
