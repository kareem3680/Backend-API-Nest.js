import request from 'supertest';
import { User } from '../src/modules/identity/entities/user.entity.js';
import { Company } from '../src/modules/identity/entities/company.entity.js';
import { Notification } from '../src/modules/notifications/entities/notification.entity.js';
import { NotificationRead } from '../src/modules/notifications/entities/notification-read.entity.js';
import { RefreshToken } from '../src/modules/identity/entities/refresh-token.entity.js';
import {
  createCompany,
  createE2eApp,
  createNotification,
  createUser,
  E2eContext,
  tokensFor,
  superAdminFor,
} from './e2e-app.js';

type Tokens = { accessToken: string; refreshToken: string };
type ListedNotification = { id: string; status: string };

describe('Data integrity (e2e)', () => {
  let ctx: E2eContext;
  let superAdmin: User;
  let tokens: Record<string, Tokens>;

  const api = (path: string) => `/api/v1${path}`;
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const server = () => ctx.app.getHttpServer();

  const signIn = async (user: User) => {
    tokens[user.id] = await tokensFor(ctx, user);
    return tokens[user.id];
  };

  const list = async (user: User, query: Record<string, unknown> = {}) => {
    const res = await request(server())
      .get(api('/notifications'))
      .query({ limit: 100, ...query })
      .set(bearer(tokens[user.id].accessToken))
      .expect(200);
    return (res.body as { data: { data: ListedNotification[] } }).data.data;
  };

  const unreadCount = async (user: User) => {
    const res = await request(server())
      .get(api('/notifications/unread/count'))
      .set(bearer(tokens[user.id].accessToken))
      .expect(200);
    return (res.body as { data: { count: number } }).data.count;
  };

  const send = async (body: Record<string, unknown>) => {
    const res = await request(server())
      .post(api('/notifications/send'))
      .send({ title: 'Hello', message: 'World', ...body })
      .set(bearer(tokens[superAdmin.id].accessToken))
      .expect(201);
    const envelope = res.body as {
      status: string;
      data: { id: string; status: string };
    };
    expect(envelope.status).toBe('success');
    return envelope.data.id;
  };

  beforeAll(async () => {
    ctx = await createE2eApp();
    tokens = {};
    superAdmin = await superAdminFor(ctx);
    await signIn(superAdmin);
  });

  afterAll(async () => {
    await ctx?.app.close();
  });

  describe('per-recipient notification read state', () => {
    let company: Company;
    let first: User;
    let second: User;
    let roleNotification: string;

    beforeAll(async () => {
      company = await createCompany(ctx, 'reads');
      first = await createUser(ctx, 'reader-1', 'user', company.id);
      second = await createUser(ctx, 'reader-2', 'user', company.id);
      await signIn(first);
      await signIn(second);

      roleNotification = (
        await createNotification(
          ctx,
          { title: 'Role', message: 'Company wide', companyId: company.id },
          { toRole: ['user'] },
        )
      ).id;
    });

    it('marks a role notification read only for the reader', async () => {
      expect(await unreadCount(first)).toBe(1);
      expect(await unreadCount(second)).toBe(1);

      const res = await request(server())
        .patch(api(`/notifications/mark/${roleNotification}`))
        .set(bearer(tokens[first.id].accessToken))
        .expect(200);
      expect(res.body).toMatchObject({
        status: 'success',
        data: { id: roleNotification, status: 'read' },
      });

      expect(await unreadCount(first)).toBe(0);
      expect(await unreadCount(second)).toBe(1);
      expect(
        (await list(first)).find((n) => n.id === roleNotification)?.status,
      ).toBe('read');
      expect(
        (await list(second)).find((n) => n.id === roleNotification)?.status,
      ).toBe('unread');
    });

    it('filters by the reader status', async () => {
      expect(
        (await list(first, { status: 'unread' })).map((n) => n.id),
      ).not.toContain(roleNotification);
      expect(
        (await list(second, { status: 'unread' })).map((n) => n.id),
      ).toContain(roleNotification);
      await request(server())
        .get(api('/notifications'))
        .query({ status: 'deleted' })
        .set(bearer(tokens[first.id].accessToken))
        .expect(400);
    });

    it('filters by module and importance', async () => {
      const urgent = await send({
        toUser: [first.id],
        module: 'billing',
        importance: 'high',
      });

      expect(
        (await list(first, { module: 'billing' })).map((n) => n.id),
      ).toEqual([urgent]);
      expect(
        (await list(first, { importance: 'high' })).map((n) => n.id),
      ).toEqual([urgent]);
      expect(
        (await list(first, { module: 'billing', importance: 'low' })).map(
          (n) => n.id,
        ),
      ).toEqual([]);
      await request(server())
        .get(api('/notifications'))
        .query({ importance: 'urgent' })
        .set(bearer(tokens[first.id].accessToken))
        .expect(400);
      await request(server())
        .get(api('/notifications'))
        .query({ title: 'Hello' })
        .set(bearer(tokens[first.id].accessToken))
        .expect(400);

      await request(server())
        .patch(api(`/notifications/mark/${urgent}`))
        .set(bearer(tokens[first.id].accessToken))
        .expect(200);
    });

    it('refuses roles that do not exist as recipients', async () => {
      await request(server())
        .post(api('/notifications/send'))
        .send({ title: 'Hello', message: 'World', toRole: ['owner'] })
        .set(bearer(tokens[superAdmin.id].accessToken))
        .expect(400);
    });

    it.each(['/notifications', '/notifications/send'])(
      'refuses a sender in the body of POST %s; the sender is the signed-in user',
      async (path) => {
        const res = await request(server())
          .post(api(path))
          .send({
            title: 'Hello',
            message: 'World',
            toUser: [superAdmin.id],
            from: first.id,
          })
          .set(bearer(tokens[superAdmin.id].accessToken))
          .expect(400);
        expect((res.body as { message: string }).message).toContain('from');

        const sent = await request(server())
          .post(api(path))
          .send({ title: 'Hello', message: 'World', toUser: [superAdmin.id] })
          .set(bearer(tokens[superAdmin.id].accessToken))
          .expect(201);
        const { id } = (sent.body as { data: { id: string } }).data;
        expect(
          (
            await ctx.dataSource
              .getRepository(Notification)
              .findOneByOrFail({ id })
          ).fromUserId,
        ).toBe(superAdmin.id);
      },
    );

    it("refreshes recipients' cached lists when a notification is sent", async () => {
      await list(second);
      const before = await unreadCount(second);

      const direct = await send({ toUser: [second.id] });

      expect((await list(second)).map((n) => n.id)).toContain(direct);
      expect(await unreadCount(second)).toBe(before + 1);
    });

    it('marks direct and role notifications with mark-all', async () => {
      const res = await request(server())
        .patch(api('/notifications/mark-all'))
        .set(bearer(tokens[second.id].accessToken))
        .expect(200);

      expect(
        (res.body as { data: { modifiedCount: number } }).data.modifiedCount,
      ).toBe(2);
      expect(await unreadCount(second)).toBe(0);
      expect(await unreadCount(first)).toBe(0);
    });

    it('rejects a malformed notification id', async () => {
      await request(server())
        .patch(api('/notifications/mark/not-a-uuid'))
        .set(bearer(tokens[first.id].accessToken))
        .expect(400);
    });
  });

  describe('company suspension', () => {
    let company: Company;
    let member: User;
    let deactivatedMember: User;

    beforeAll(async () => {
      company = await createCompany(ctx, 'suspend');
      member = await createUser(ctx, 'member', 'user', company.id);
      deactivatedMember = await createUser(ctx, 'former', 'user', company.id);
      await ctx.dataSource
        .getRepository(User)
        .update(deactivatedMember.id, { active: false });
      await signIn(member);
    });

    const toggle = (action: 'deactivate' | 'activate') =>
      request(server())
        .patch(api(`/companies/${action}/${company.id}`))
        .set(bearer(tokens[superAdmin.id].accessToken))
        .expect(200);

    it('blocks members while suspended without touching their own status', async () => {
      await toggle('deactivate');

      await request(server())
        .get(api('/profile/me'))
        .set(bearer(tokens[member.id].accessToken))
        .expect(401);
      await request(server())
        .post(api('/auth/log-in'))
        .send({ email: member.email, password: 'Passw0rd' })
        .expect(401);
      await request(server())
        .post(api('/auth/refresh'))
        .send({ refreshToken: tokens[member.id].refreshToken })
        .expect(401);

      const users = ctx.dataSource.getRepository(User);
      expect((await users.findOneByOrFail({ id: member.id })).active).toBe(
        true,
      );
    });

    it('refuses new users in a suspended company', async () => {
      await request(server())
        .post(api('/admin-dashboard'))
        .send({
          name: 'Late joiner',
          email: `late-${company.id}@user.test`,
          role: 'user',
          password: 'Passw0rd',
          passwordConfirmation: 'Passw0rd',
          companyId: company.id,
        })
        .set(bearer(tokens[superAdmin.id].accessToken))
        .expect(400);
    });

    it('keeps individually deactivated users inactive after reactivation', async () => {
      await toggle('activate');

      await request(server())
        .post(api('/auth/refresh'))
        .send({ refreshToken: tokens[member.id].refreshToken })
        .expect(401);

      await request(server())
        .post(api('/auth/log-in'))
        .send({ email: member.email, password: 'Passw0rd' })
        .expect(201);
      await request(server())
        .post(api('/auth/log-in'))
        .send({ email: deactivatedMember.email, password: 'Passw0rd' })
        .expect(401);
    });

    it.each(['Expired', 'under-liquidation', 'active'])(
      'keeps the legal state %s through suspension and reactivation',
      async (legalState) => {
        const companies = ctx.dataSource.getRepository(Company);
        await companies.update(company.id, { legalState });

        await toggle('deactivate');
        expect(
          (await companies.findOneByOrFail({ id: company.id })).legalState,
        ).toBe(legalState);

        await toggle('activate');
        const reactivated = await companies.findOneByOrFail({ id: company.id });
        expect(reactivated).toMatchObject({ active: true, legalState });
      },
    );
  });

  describe('user creation', () => {
    it('allocates distinct job ids under concurrent requests', async () => {
      const company = await createCompany(ctx, 'jobs');
      const responses = await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          request(server())
            .post(api('/admin-dashboard'))
            .send({
              name: `Worker ${i}`,
              email: `worker-${i}-${company.id}@user.test`,
              role: 'user',
              password: 'Passw0rd',
              passwordConfirmation: 'Passw0rd',
              companyId: company.id,
            })
            .set(bearer(tokens[superAdmin.id].accessToken)),
        ),
      );

      expect(responses.map((res) => res.status)).toEqual(Array(8).fill(201));
      const jobIds = (
        await ctx.dataSource
          .getRepository(User)
          .find({ where: { companyId: company.id }, select: { jobId: true } })
      ).map((user) => user.jobId);
      expect(new Set(jobIds).size).toBe(8);
    });

    it('answers 400, not 500, when concurrent requests take the same email', async () => {
      const company = await createCompany(ctx, 'same-email');
      const email = `same-${company.id}@user.test`;
      const responses = await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
          request(server())
            .post(api('/admin-dashboard'))
            .send({
              name: `Twin ${i}`,
              email,
              role: 'user',
              password: 'Passw0rd',
              passwordConfirmation: 'Passw0rd',
              companyId: company.id,
            })
            .set(bearer(tokens[superAdmin.id].accessToken)),
        ),
      );

      const statuses = responses.map((res) => res.status).sort((a, b) => a - b);
      expect(statuses).toEqual([201, 400, 400, 400, 400, 400]);
      for (const res of responses.filter((r) => r.status === 400)) {
        expect((res.body as { message: string }).message).toBe(
          'Email already exists',
        );
      }
    });

    it('answers 400 when concurrent requests create companies with the same tax number', async () => {
      const taxNumber = `TAX-race-${Date.now()}`;
      const responses = await Promise.all(
        Array.from({ length: 4 }, (_, i) =>
          request(server())
            .post(api('/companies'))
            .send({
              name: `race-${i}-${taxNumber}`,
              nameAr: 'race',
              nameEn: 'race',
              email: `race-${i}-${taxNumber}@company.test`,
              phone: '000',
              whatsapp: '000',
              commercialRegisterNumber: `CR-race-${i}-${taxNumber}`,
              country: 'EG',
              politicalManager: 'Manager',
              taxNumber,
              legalEntityName: 'race',
              city: 'Cairo',
            })
            .set(bearer(tokens[superAdmin.id].accessToken)),
        ),
      );

      expect(responses.map((res) => res.status).sort((a, b) => a - b)).toEqual([
        201, 400, 400, 400,
      ]);
    });

    it('validates the company id and the profile name length', async () => {
      await request(server())
        .get(api('/companies/not-a-uuid/users'))
        .set(bearer(tokens[superAdmin.id].accessToken))
        .expect(400);
      await request(server())
        .patch(api('/profile/me'))
        .send({ name: 'x'.repeat(31) })
        .set(bearer(tokens[superAdmin.id].accessToken))
        .expect(400);
    });
  });

  describe('company deletion', () => {
    it('removes the company with its users, notifications and read state', async () => {
      const company = await createCompany(ctx, 'delete');
      const member = await createUser(ctx, 'doomed', 'user', company.id);
      await signIn(member);
      const notification = await createNotification(
        ctx,
        { title: 'Company', message: 'Scoped', companyId: company.id },
        { toRole: ['user'] },
      );
      await request(server())
        .patch(api(`/notifications/mark/${notification.id}`))
        .set(bearer(tokens[member.id].accessToken))
        .expect(200);

      await request(server())
        .delete(api(`/companies/${company.id}`))
        .set(bearer(tokens[superAdmin.id].accessToken))
        .expect(200);

      const { dataSource } = ctx;
      expect(
        await dataSource.getRepository(Company).countBy({ id: company.id }),
      ).toBe(0);
      expect(
        await dataSource.getRepository(User).countBy({ companyId: company.id }),
      ).toBe(0);
      expect(
        await dataSource
          .getRepository(Notification)
          .countBy({ companyId: company.id }),
      ).toBe(0);
      expect(
        await dataSource
          .getRepository(NotificationRead)
          .countBy({ notificationId: notification.id }),
      ).toBe(0);
      expect(
        await dataSource
          .getRepository(RefreshToken)
          .countBy({ userId: member.id }),
      ).toBe(0);
    });
  });
});
