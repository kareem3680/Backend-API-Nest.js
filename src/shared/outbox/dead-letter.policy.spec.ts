import { DeadLetterPolicy } from './dead-letter.policy.js';
import { User } from '../../modules/identity/entities/user.entity.js';

const as = (role: User['role']): User => Object.assign(new User(), { role });

describe('DeadLetterPolicy', () => {
  const policy = new DeadLetterPolicy();

  it('lets only the super admin manage dead letters', () => {
    expect(policy.manage(as('super-admin'))).toBe(true);
    expect(policy.manage(as('admin'))).toBe(false);
    expect(policy.manage(as('user'))).toBe(false);
    expect(policy.manage(null)).toBe(false);
  });
});
