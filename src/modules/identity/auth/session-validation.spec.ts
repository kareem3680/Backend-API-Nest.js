import {
  getSessionError,
  getTokenSessionError,
  PASSWORD_VERSION_CLAIM,
  SESSION_ERRORS,
  SESSION_VERSION_CLAIM,
  SIGNED_IN_AT_CLAIM,
} from './session-validation.js';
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

  it('refuses a sign-in that verified an older password version, even when it is newer than the change', () => {
    const changedAt = new Date();
    const user = buildUser({ changedPasswordAt: changedAt });

    expect(getSessionError(user, now(), changedAt.getTime() + 50, 0)).toBe(
      SESSION_ERRORS.PASSWORD_CHANGED,
    );
    expect(
      getSessionError(
        user,
        now(),
        changedAt.getTime() + 50,
        changedAt.getTime() - 1,
      ),
    ).toBe(SESSION_ERRORS.PASSWORD_CHANGED);
  });

  it('accepts a sign-in that verified the current password version', () => {
    const changedAt = new Date();

    expect(
      getSessionError(
        buildUser({ changedPasswordAt: changedAt }),
        now(),
        changedAt.getTime(),
        changedAt.getTime(),
      ),
    ).toBeNull();
    expect(getSessionError(buildUser(), now(), Date.now(), 0)).toBeNull();
  });

  it('reads the issue time, sign-in time and password version from token claims', () => {
    const changedAt = new Date();
    const user = buildUser({ changedPasswordAt: changedAt });
    const claims = {
      iat: now(),
      [SIGNED_IN_AT_CLAIM]: changedAt.getTime() + 50,
    };

    expect(
      getTokenSessionError(user, {
        ...claims,
        [PASSWORD_VERSION_CLAIM]: changedAt.getTime(),
      }),
    ).toBeNull();
    expect(
      getTokenSessionError(user, { ...claims, [PASSWORD_VERSION_CLAIM]: 0 }),
    ).toBe(SESSION_ERRORS.PASSWORD_CHANGED);
    expect(
      getTokenSessionError(user, { ...claims, [PASSWORD_VERSION_CLAIM]: '0' }),
    ).toBeNull();
  });

  it('refuses a token of a session version that ended', () => {
    const user = buildUser({ sessionVersion: 2 });
    const errorAt = (version?: number) =>
      getTokenSessionError(user, {
        iat: now(),
        [SESSION_VERSION_CLAIM]: version,
      });

    expect(errorAt(2)).toBeNull();
    expect(errorAt(1)).toBe(SESSION_ERRORS.ENDED);
    expect(errorAt(undefined)).toBe(SESSION_ERRORS.ENDED);
  });

  it('accepts a token issued before session versions until the first session end', () => {
    expect(
      getTokenSessionError(buildUser({ sessionVersion: 0 }), { iat: now() }),
    ).toBeNull();
  });
});
