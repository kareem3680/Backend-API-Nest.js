import { randomUUID } from 'crypto';
import { Logger } from '@nestjs/common';
import request from 'supertest';
import {
  createCompany,
  createE2eApp,
  createUser,
  E2eContext,
  tokensFor,
  superAdminFor,
} from './e2e-app.js';

type Caller = 'guest' | 'user' | 'admin' | 'superAdmin';
type Expected = 401 | 403 | 'allowed';
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

interface RouteCase {
  method: Method;
  path: string;
  expected: Record<Caller, Expected>;
}

const SIGNED_IN: Record<Caller, Expected> = {
  guest: 401,
  user: 'allowed',
  admin: 'allowed',
  superAdmin: 'allowed',
};
const GLOBAL_ROLES: Record<Caller, Expected> = {
  guest: 401,
  user: 403,
  admin: 'allowed',
  superAdmin: 'allowed',
};
const SUPER_ADMIN: Record<Caller, Expected> = {
  guest: 401,
  user: 403,
  admin: 403,
  superAdmin: 'allowed',
};

// Unknown ids: an allowed call reaches the handler and answers 404 or 400, and changes nothing.
const id = randomUUID();

const PUBLIC_ROUTES: [Method, string][] = [
  ['get', '/'],
  ['post', '/auth/log-in'],
  ['post', '/auth/refresh'],
  ['post', '/forget-password/send-reset-code'],
  ['post', '/forget-password/resend-reset-code'],
  ['post', '/forget-password/verify-reset-code'],
  ['put', '/forget-password/reset-password'],
];

// Liveness and readiness probes, served outside /api/v1.
const UNVERSIONED_PUBLIC_ROUTES: [Method, string][] = [
  ['get', '/health'],
  ['get', '/ready'],
];

const PROTECTED_ROUTES: RouteCase[] = [
  { method: 'patch', path: '/update-password', expected: SIGNED_IN },
  { method: 'get', path: '/profile/me', expected: SIGNED_IN },
  { method: 'patch', path: '/profile/me', expected: SIGNED_IN },
  { method: 'post', path: '/profile/me/send-email-code', expected: SIGNED_IN },
  {
    method: 'post',
    path: '/profile/me/verify-email-code',
    expected: SIGNED_IN,
  },
  { method: 'put', path: '/profile/me/change-email', expected: SIGNED_IN },
  { method: 'put', path: '/profile/me/push-device', expected: SIGNED_IN },

  { method: 'post', path: '/companies', expected: SUPER_ADMIN },
  { method: 'get', path: '/companies', expected: SUPER_ADMIN },
  { method: 'get', path: `/companies/${id}`, expected: SUPER_ADMIN },
  { method: 'patch', path: `/companies/${id}`, expected: SUPER_ADMIN },
  { method: 'delete', path: `/companies/${id}`, expected: SUPER_ADMIN },
  {
    method: 'patch',
    path: `/companies/deactivate/${id}`,
    expected: SUPER_ADMIN,
  },
  { method: 'patch', path: `/companies/activate/${id}`, expected: SUPER_ADMIN },
  { method: 'get', path: `/companies/${id}/users`, expected: SUPER_ADMIN },

  { method: 'get', path: '/outbox/dead-letters', expected: SUPER_ADMIN },
  { method: 'get', path: `/outbox/dead-letters/${id}`, expected: SUPER_ADMIN },
  {
    method: 'post',
    path: `/outbox/dead-letters/${id}/requeue`,
    expected: SUPER_ADMIN,
  },

  { method: 'get', path: '/admin-dashboard', expected: GLOBAL_ROLES },
  { method: 'post', path: '/admin-dashboard', expected: GLOBAL_ROLES },
  { method: 'get', path: `/admin-dashboard/${id}`, expected: GLOBAL_ROLES },
  { method: 'patch', path: `/admin-dashboard/${id}`, expected: GLOBAL_ROLES },
  {
    method: 'patch',
    path: `/admin-dashboard/deactivate/${id}`,
    expected: GLOBAL_ROLES,
  },
  {
    method: 'patch',
    path: `/admin-dashboard/activate/${id}`,
    expected: GLOBAL_ROLES,
  },

  { method: 'post', path: '/notifications', expected: GLOBAL_ROLES },
  { method: 'post', path: '/notifications/send', expected: GLOBAL_ROLES },
  { method: 'get', path: '/notifications', expected: SIGNED_IN },
  { method: 'get', path: '/notifications/unread/count', expected: SIGNED_IN },
  { method: 'patch', path: `/notifications/mark/${id}`, expected: SIGNED_IN },
  { method: 'patch', path: '/notifications/mark-all', expected: SIGNED_IN },

  // Last: it ends the caller's sessions, access tokens included.
  { method: 'post', path: '/auth/log-out', expected: SIGNED_IN },
];

const CALLERS: Caller[] = ['guest', 'user', 'admin', 'superAdmin'];

describe('Authorization (e2e)', () => {
  let ctx: E2eContext;
  let authorizationLogs: string[];
  const accessTokens: Partial<Record<Caller, string>> = {};

  const api = (path: string) => `/api/v1${path === '/' ? '' : path}`;
  const call = (method: Method, path: string, caller: Caller) => {
    const req = request(ctx.app.getHttpServer())[method](api(path)).send({});
    const token = accessTokens[caller];
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };

  beforeAll(async () => {
    authorizationLogs = [];
    for (const level of ['error', 'warn'] as const) {
      const original = Logger.prototype[level];
      vi.spyOn(Logger.prototype, level).mockImplementation(function (
        this: Logger,
        message: unknown,
        ...rest: unknown[]
      ) {
        if (
          (this as unknown as { context?: string }).context === 'Authorization'
        ) {
          authorizationLogs.push(String(message));
        }
        return original.call(this, message, ...rest);
      });
    }

    ctx = await createE2eApp();

    const company = await createCompany(ctx, 'authz');
    const users = {
      user: await createUser(ctx, 'authz-user', 'user', company.id),
      admin: await createUser(ctx, 'authz-admin', 'admin', null),
      superAdmin: await superAdminFor(ctx),
    };
    for (const caller of ['user', 'admin', 'superAdmin'] as const) {
      accessTokens[caller] = (await tokensFor(ctx, users[caller])).accessToken;
    }
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await ctx?.app.close();
  });

  it('declares a check on every handler', () => {
    expect(authorizationLogs).toEqual([]);
  });

  it.each(PUBLIC_ROUTES)('%s %s is open to guests', async (method, path) => {
    const res = await call(method, path, 'guest');

    expect([401, 403]).not.toContain(res.status);
    expect(res.status).toBeLessThan(500);
  });

  it.each(UNVERSIONED_PUBLIC_ROUTES)(
    '%s %s is open to guests',
    async (method, path) => {
      await request(ctx.app.getHttpServer())[method](path).expect(200);
    },
  );

  describe.each(PROTECTED_ROUTES)(
    '$method $path',
    ({ method, path, expected }) => {
      it.each(CALLERS)('as %s', async (caller) => {
        const res = await call(method, path, caller);
        const outcome = expected[caller];

        if (outcome === 'allowed') {
          expect([401, 403]).not.toContain(res.status);
          expect(res.status).toBeLessThan(500);
        } else {
          expect(res.status).toBe(outcome);
        }
      });
    },
  );

  it('keeps a tenant user without a company out of notifications', async () => {
    const orphan = await createUser(ctx, 'authz-orphan', 'user', null);
    const { accessToken } = await tokensFor(ctx, orphan);

    await request(ctx.app.getHttpServer())
      .get(api('/notifications'))
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(403);
  });

  it('serves no self-registration', async () => {
    await call('post', '/auth/sign-up', 'guest').expect(404);
  });

  it('covers every route the app serves', () => {
    const normalize = (route: string) =>
      route.replaceAll(id, ':param').replace(/:[A-Za-z]+/g, ':param');
    const covered = [
      ...PUBLIC_ROUTES.map(([method, path]) => `${method} ${api(path)}`),
      ...UNVERSIONED_PUBLIC_ROUTES.map(([method, path]) => `${method} ${path}`),
      ...PROTECTED_ROUTES.map(({ method, path }) => `${method} ${api(path)}`),
    ].map(normalize);

    const router = (
      ctx.app.getHttpAdapter().getInstance() as {
        router: {
          stack: {
            route?: { path: string; methods: Record<string, boolean> };
          }[];
        };
      }
    ).router;
    const served = router.stack.flatMap(({ route }) =>
      route
        ? Object.keys(route.methods).map((method) =>
            normalize(`${method} ${route.path}`),
          )
        : [],
    );

    expect(served).toHaveLength(40);
    expect(new Set(covered)).toEqual(new Set(served));
  });
});
