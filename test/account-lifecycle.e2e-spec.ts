import request from 'supertest';
import { User } from '../src/modules/identity/entities/user.entity.js';
import { Company } from '../src/modules/identity/entities/company.entity.js';
import { UsersRepository } from '../src/modules/identity/users/repository/users.repository.js';
import {
  createCompany,
  createE2eApp,
  createUser,
  E2eContext,
  fcmTokensOf,
  superAdminFor,
  tokensFor,
  waitFor,
} from './e2e-app.js';

// What a deactivated account, or an account of a suspended company, can still reach.
describe('Account lifecycle (e2e)', () => {
  let ctx: E2eContext;
  let rootToken: string;
  let activeCompany: Company;
  let suspendedCompany: Company;

  const api = (path: string) => `/api/v1${path}`;
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const http = () => request(ctx.app.getHttpServer());

  const deactivate = (user: User) =>
    http()
      .patch(api(`/admin-dashboard/deactivate/${user.id}`))
      .set(bearer(rootToken))
      .expect(200);

  const sendResetCode = (user: User) =>
    http()
      .post(api('/forget-password/send-reset-code'))
      .send({ email: user.email })
      .expect(201);

  const codeMailedTo = async (user: User) => {
    const mail = await waitFor(() =>
      Promise.resolve(ctx.mailbox.find({ to: user.email! })),
    );
    return /is (\d{6})\./.exec(mail.text!)![1];
  };

  beforeAll(async () => {
    ctx = await createE2eApp();
    rootToken = (await tokensFor(ctx, await superAdminFor(ctx))).accessToken;
    activeCompany = await createCompany(ctx, 'lifecycle-active');
    suspendedCompany = await createCompany(ctx, 'lifecycle-suspended');
  });

  afterAll(async () => {
    await ctx?.app.close();
  });

  describe('password reset', () => {
    it('sends no code to a deactivated account and answers as for any email', async () => {
      const control = await createUser(
        ctx,
        'reset-ok',
        'user',
        activeCompany.id,
      );
      const user = await createUser(ctx, 'reset-off', 'user', activeCompany.id);
      await deactivate(user);

      const refused = await sendResetCode(user);
      const accepted = await sendResetCode(control);

      expect(refused.body).toEqual(accepted.body);
      await codeMailedTo(control);
      expect(ctx.mailbox.find({ to: user.email! })).toBeUndefined();
    });

    it('sends no code to a user of a suspended company', async () => {
      const user = await createUser(
        ctx,
        'reset-suspended',
        'user',
        suspendedCompany.id,
      );
      await http()
        .patch(api(`/companies/deactivate/${suspendedCompany.id}`))
        .set(bearer(rootToken))
        .expect(200);
      const control = await createUser(
        ctx,
        'reset-ok2',
        'user',
        activeCompany.id,
      );

      await sendResetCode(user);
      await sendResetCode(control);

      await codeMailedTo(control);
      expect(ctx.mailbox.find({ to: user.email! })).toBeUndefined();
    });

    it('refuses a code mailed before the account was deactivated', async () => {
      const user = await createUser(
        ctx,
        'reset-late',
        'user',
        activeCompany.id,
      );
      await sendResetCode(user);
      const code = await codeMailedTo(user);
      await deactivate(user);

      await http()
        .post(api('/forget-password/verify-reset-code'))
        .send({ email: user.email, resetCode: code })
        .expect(401);
      await http()
        .put(api('/forget-password/reset-password'))
        .send({
          email: user.email,
          verificationToken: 't'.repeat(43),
          newPassword: 'Passw0rd-new',
          confirmNewPassword: 'Passw0rd-new',
        })
        .expect(400);
    });
  });

  describe('push devices and delivery', () => {
    it('forgets the device tokens of a deactivated user', async () => {
      const user = await createUser(ctx, 'device', 'user', activeCompany.id);
      await http()
        .post(api('/auth/log-in'))
        .send({ email: user.email, password: 'Passw0rd', fcmToken: 'device-1' })
        .expect(201);
      expect(await fcmTokensOf(ctx, user.id)).toEqual(['device-1']);

      await deactivate(user);

      expect(await fcmTokensOf(ctx, user.id)).toEqual([]);
    });

    it('delivers only to accounts that can sign in', async () => {
      const company = await createCompany(ctx, 'lifecycle-delivery');
      const active = await createUser(ctx, 'to-active', 'user', company.id);
      const inactive = await createUser(ctx, 'to-inactive', 'user', company.id);
      const admin = await createUser(ctx, 'to-admin', 'admin', null);
      await ctx.dataSource.getRepository(User).update(inactive.id, {
        active: false,
      });
      const users = ctx.app.get(UsersRepository);
      const ids = (found: User[]) => found.map((user) => user.id).sort();

      expect(
        ids(
          await users.findUsersByIds([active.id, inactive.id, admin.id], null),
        ),
      ).toEqual([active.id, admin.id].sort());
      expect(ids(await users.findUsersByRoles(['user'], company.id))).toEqual([
        active.id,
      ]);

      await ctx.dataSource
        .getRepository(Company)
        .update(company.id, { active: false });

      expect(
        ids(await users.findUsersByIds([active.id, admin.id], null)),
      ).toEqual([admin.id]);
      expect(await users.findUsersByRoles(['user'], company.id)).toEqual([]);
    });
  });

  describe('role changes between company and global roles', () => {
    const changeRole = (user: User, body: Record<string, unknown>) =>
      http()
        .patch(api(`/admin-dashboard/${user.id}`))
        .set(bearer(rootToken))
        .send(body);
    const stored = (user: User) =>
      ctx.dataSource.getRepository(User).findOneByOrFail({ id: user.id });

    it('takes a promoted user out of their company, and the admin dashboard opens', async () => {
      const user = await createUser(ctx, 'promoted', 'user', activeCompany.id);
      const { accessToken } = await tokensFor(ctx, user);

      await changeRole(user, { role: 'admin' }).expect(200);

      expect(await stored(user)).toMatchObject({
        role: 'admin',
        companyId: null,
        jobId: null,
      });
      await http()
        .get(api('/admin-dashboard'))
        .set(bearer(accessToken))
        .expect(200);
    });

    it('moves a demoted admin into the given company with the next job id', async () => {
      const company = await createCompany(ctx, 'lifecycle-demotion');
      await createUser(ctx, 'first-employee', 'user', company.id);
      await ctx.dataSource
        .getRepository(User)
        .update({ companyId: company.id }, { jobId: 4 });
      const admin = await createUser(ctx, 'demoted', 'admin', null);
      const { accessToken } = await tokensFor(ctx, admin);

      await changeRole(admin, { role: 'user' }).expect(400);
      await changeRole(admin, { role: 'user', companyId: company.id }).expect(
        200,
      );

      expect(await stored(admin)).toMatchObject({
        role: 'user',
        companyId: company.id,
        jobId: 5,
      });
      await http()
        .get(api('/notifications'))
        .set(bearer(accessToken))
        .expect(200);
      await http()
        .get(api('/admin-dashboard'))
        .set(bearer(accessToken))
        .expect(403);
    });

    it('refuses a suspended company, and a company id where none is needed', async () => {
      const admin = await createUser(ctx, 'stays-admin', 'admin', null);
      const user = await createUser(
        ctx,
        'stays-user',
        'user',
        activeCompany.id,
      );
      const suspended = await createCompany(ctx, 'lifecycle-closed');
      await ctx.dataSource
        .getRepository(Company)
        .update(suspended.id, { active: false });

      await changeRole(admin, { role: 'user', companyId: suspended.id }).expect(
        400,
      );
      await changeRole(user, {
        role: 'user',
        companyId: activeCompany.id,
      }).expect(400);
      await changeRole(user, {
        role: 'admin',
        companyId: activeCompany.id,
      }).expect(400);

      expect(await stored(admin)).toMatchObject({
        role: 'admin',
        companyId: null,
      });
      expect(await stored(user)).toMatchObject({
        role: 'user',
        companyId: activeCompany.id,
      });
    });
  });

  describe('account creation input', () => {
    const create = (body: Record<string, unknown>) =>
      http()
        .post(api('/admin-dashboard'))
        .set(bearer(rootToken))
        .send({
          name: 'New user',
          email: `new-${Date.now()}@user.test`,
          role: 'user',
          companyId: activeCompany.id,
          password: 'Passw0rd',
          passwordConfirmation: 'Passw0rd',
          ...body,
        });

    it.each([
      ['shorter than 8 characters', 'Pass0rd'],
      ['longer than 128 characters', `Passw0rd${'x'.repeat(121)}`],
      ['without a number', 'Password'],
    ])('refuses a password %s', async (_, password) => {
      await create({ password, passwordConfirmation: password }).expect(400);
    });

    it('answers 400, not 500, to a company id that is not a UUID', async () => {
      await create({ companyId: 'not-a-uuid' }).expect(400);
    });

    it('creates the user with an 8-character password', async () => {
      await create({}).expect(201);
    });
  });
});
