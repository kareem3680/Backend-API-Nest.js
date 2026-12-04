import { NotificationPolicy } from './notification.policy.js';
import { User } from '../../identity/entities/user.entity.js';

const as = (role: User['role'], companyId: string | null): User =>
  Object.assign(new User(), { role, companyId });

describe('NotificationPolicy', () => {
  const policy = new NotificationPolicy();

  it('lets only global roles send', () => {
    expect(policy.send(as('super-admin', null))).toBe(true);
    expect(policy.send(as('admin', null))).toBe(true);
    expect(policy.send(as('user', 'company-a'))).toBe(false);
    expect(policy.send(null)).toBe(false);
  });

  it('needs a global role or a company to read', () => {
    expect(policy.read(as('admin', null))).toBe(true);
    expect(policy.read(as('user', 'company-a'))).toBe(true);
    expect(policy.read(as('user', null))).toBe(false);
    expect(policy.read(null)).toBe(false);
  });
});
