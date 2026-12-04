import { getSessionError, SESSION_ERRORS } from './session-validation.js';
import { User } from '../entities/user.entity.js';
import { Company } from '../entities/company.entity.js';
import { JwtPayload } from '../../../common/interfaces/jwt-payload.interface.js';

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

const accessPayload = (overrides: Partial<JwtPayload> = {}): JwtPayload => ({
  userId: 'user-1',
  companyId: 'company-a',
  role: 'user',
  type: 'access',
  iat: Math.floor(Date.now() / 1000),
  ...overrides,
});

describe('getSessionError', () => {
  it('accepts a valid access token', () => {
    expect(getSessionError(accessPayload(), buildUser())).toBeNull();
  });

  it.each([
    ['refresh token', accessPayload({ type: 'refresh' })],
    ['untyped legacy token', accessPayload({ type: undefined })],
  ])('rejects a %s used as an access token', (_label, payload) => {
    expect(getSessionError(payload, buildUser())).toBe(
      SESSION_ERRORS.WRONG_TOKEN_TYPE,
    );
  });

  it('rejects a deactivated user', () => {
    expect(getSessionError(accessPayload(), buildUser({ active: false }))).toBe(
      SESSION_ERRORS.DEACTIVATED,
    );
  });

  it('rejects a member of a suspended company', () => {
    const user = buildUser({
      company: Object.assign(new Company(), { id: 'company-a', active: false }),
    });

    expect(getSessionError(accessPayload(), user)).toBe(
      SESSION_ERRORS.COMPANY_SUSPENDED,
    );
  });

  it('treats a tenant user without a loaded company as suspended', () => {
    expect(
      getSessionError(accessPayload(), buildUser({ company: undefined })),
    ).toBe(SESSION_ERRORS.COMPANY_SUSPENDED);
  });

  it('rejects tokens issued before a password change', () => {
    const iat = Math.floor(Date.now() / 1000) - 60;
    const user = buildUser({ changedPasswordAt: new Date() });

    expect(getSessionError(accessPayload({ iat }), user)).toBe(
      SESSION_ERRORS.PASSWORD_CHANGED,
    );
  });

  it('rejects a tenant user whose company differs from the token', () => {
    expect(
      getSessionError(accessPayload({ companyId: 'company-b' }), buildUser()),
    ).toBe(SESSION_ERRORS.COMPANY_MISMATCH);
  });

  it('allows global roles without a company', () => {
    const user = buildUser({
      role: 'super-admin',
      companyId: null,
      company: null,
    });

    expect(
      getSessionError(
        accessPayload({ role: 'super-admin', companyId: null }),
        user,
      ),
    ).toBeNull();
  });
});
