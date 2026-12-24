import { getSessionError, SESSION_ERRORS } from './session-validation.js';
import { User } from '../entities/user.entity.js';
import { Company } from '../entities/company.entity.js';

const buildUser = (overrides: Partial<User> = {}): User =>
  Object.assign(new User(), {
    id: 'user-1',
    role: 'user',
    companyId: 'company-a',
    company: Object.assign(new Company(), { id: 'company-a', active: true }),
    active: true,
    changedPasswordAt: null,
    ...overrides,
  });

const now = (): number => Math.floor(Date.now() / 1000);

describe('getSessionError', () => {
  it('accepts an active user', () => {
    expect(getSessionError(buildUser(), now())).toBeNull();
  });

  it('rejects a user that no longer exists', () => {
    expect(getSessionError(null, now())).toBe(SESSION_ERRORS.USER_NOT_FOUND);
  });

  it('rejects a deactivated user', () => {
    expect(getSessionError(buildUser({ active: false }), now())).toBe(
      SESSION_ERRORS.DEACTIVATED,
    );
  });

  it('rejects a member of a suspended company', () => {
    const user = buildUser({
      company: Object.assign(new Company(), { id: 'company-a', active: false }),
    });

    expect(getSessionError(user, now())).toBe(SESSION_ERRORS.COMPANY_SUSPENDED);
  });

  it('treats a tenant user without a loaded company as suspended', () => {
    expect(getSessionError(buildUser({ company: undefined }), now())).toBe(
      SESSION_ERRORS.COMPANY_SUSPENDED,
    );
  });

  it('rejects tokens issued before a password change', () => {
    const user = buildUser({ changedPasswordAt: new Date() });

    expect(getSessionError(user, now() - 60)).toBe(
      SESSION_ERRORS.PASSWORD_CHANGED,
    );
  });

  it('accepts a token without a sign-in time issued in the same second as the password change', () => {
    const user = buildUser({ changedPasswordAt: new Date() });

    expect(getSessionError(user, now())).toBeNull();
  });

  it('rejects a sign-in made a millisecond before the password change, in the same second', () => {
    const changedAt = new Date();
    const user = buildUser({ changedPasswordAt: changedAt });

    expect(getSessionError(user, now(), changedAt.getTime() - 1)).toBe(
      SESSION_ERRORS.PASSWORD_CHANGED,
    );
  });

  it('accepts a sign-in made at or after the password change', () => {
    const changedAt = new Date();
    const user = buildUser({ changedPasswordAt: changedAt });

    expect(getSessionError(user, now(), changedAt.getTime())).toBeNull();
    expect(getSessionError(user, now(), changedAt.getTime() + 1)).toBeNull();
  });

  it('prefers the sign-in time over the issue time', () => {
    const changedAt = new Date();
    const user = buildUser({ changedPasswordAt: changedAt });

    expect(getSessionError(user, now() - 60, changedAt.getTime())).toBeNull();
  });

  it('skips the password check when no issue time is given', () => {
    const user = buildUser({ changedPasswordAt: new Date() });

    expect(getSessionError(user)).toBeNull();
  });

  it('allows global roles without a company', () => {
    const user = buildUser({
      role: 'super-admin',
      companyId: null,
      company: null,
    });

    expect(getSessionError(user, now())).toBeNull();
  });
});
