import { getSessionError, SESSION_ERRORS } from './session-validation.js';
import { User } from '../entities/user.entity.js';
import { JwtPayload } from '../../../common/interfaces/jwt-payload.interface.js';

const buildUser = (overrides: Partial<User> = {}): User =>
  Object.assign(new User(), {
    id: 'user-1',
    role: 'user',
    companyId: 'company-a',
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
    const user = buildUser({ role: 'super-admin', companyId: null });

    expect(
      getSessionError(
        accessPayload({ role: 'super-admin', companyId: null }),
        user,
      ),
    ).toBeNull();
  });
});
