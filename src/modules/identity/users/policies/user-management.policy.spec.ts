import { UserManagementPolicy } from './user-management.policy.js';
import { User } from '../../entities/user.entity.js';

const as = (role: User['role'], id = `${role}-1`): User =>
  Object.assign(new User(), { id, role, companyId: null });

describe('UserManagementPolicy', () => {
  const policy = new UserManagementPolicy();
  const superAdmin = as('super-admin');
  const admin = as('admin');

  it('opens the dashboard to global roles only', () => {
    expect(policy.access(superAdmin)).toBe(true);
    expect(policy.access(admin)).toBe(true);
    expect(policy.access(as('user'))).toBe(false);
    expect(policy.access(null)).toBe(false);
  });

  it('lets only the super admin grant the admin role', () => {
    expect(policy.grantRole(superAdmin, 'admin')).toBe(true);
    expect(policy.grantRole(admin, 'admin')).toBe(false);
    expect(policy.grantRole(admin, 'user')).toBe(true);
  });

  it('keeps admin accounts for the super admin and nobody manages themselves', () => {
    expect(policy.manage(admin, as('user'))).toBe(true);
    expect(policy.manage(admin, as('admin', 'admin-2'))).toBe(false);
    expect(policy.manage(admin, superAdmin)).toBe(false);
    expect(policy.manage(superAdmin, admin)).toBe(true);
    expect(policy.manage(superAdmin, superAdmin)).toBe(false);
    expect(policy.manage(admin, admin)).toBe(false);
  });
});
