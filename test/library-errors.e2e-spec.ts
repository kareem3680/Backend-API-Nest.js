import { createHmac } from 'crypto';
import { gzipSync } from 'zlib';
import request from 'supertest';
import {
  createCompany,
  createE2eApp,
  createUser,
  E2eContext,
  tokensFor,
} from './e2e-app.js';
import { User } from '../src/modules/identity/entities/user.entity.js';

type Sent = request.Test;

// Errors raised by packages rather than by this code: their English text, and its translation.
describe('Library errors (e2e)', () => {
  let ctx: E2eContext;
  let user: User;

  const http = () => request(ctx.app.getHttpServer());
  const logIn = (body: string, headers: Record<string, string>) =>
    http().post('/api/v1/auth/log-in').set(headers).send(body);
  const refresh = (refreshToken: string) =>
    http().post('/api/v1/auth/refresh').send({ refreshToken });
  const withAccessToken = (token: string) =>
    http().get('/api/v1/profile/me').set('Authorization', `Bearer ${token}`);
  const signed = (payload: object, header: object = { alg: 'HS256' }) => {
    const encode = (part: object) =>
      Buffer.from(JSON.stringify(part)).toString('base64url');
    const content = `${encode(header)}.${encode(payload)}`;
    const signature = createHmac('sha256', process.env.JWT_SECRET!)
      .update(content)
      .digest('base64url');
    return `${content}.${signature}`;
  };
  const nowSeconds = () => Math.floor(Date.now() / 1000);
  const JSON_TYPE = { 'Content-Type': 'application/json' };

  const expectMessages = async (
    send: () => Sent,
    status: number,
    english: string,
    arabic: string,
  ) => {
    const en = await send().expect(status);
    expect((en.body as { message: string }).message).toBe(english);
    const ar = await send().set('Accept-Language', 'ar').expect(status);
    expect((ar.body as { message: string }).message).toBe(arabic);
  };

  beforeAll(async () => {
    ctx = await createE2eApp();
    const company = await createCompany(ctx, 'library-errors');
    user = await createUser(ctx, 'library-errors', 'user', company.id);
  });
  afterAll(async () => {
    await ctx?.app.close();
  });

  describe('refresh tokens', () => {
    it('unknown', () =>
      expectMessages(
        () => refresh('no-such-token'),
        401,
        'Refresh token invalid',
        'رمز التحديث غير صالح',
      ));

    it('expired', async () => {
      const { refreshToken } = await tokensFor(ctx, user);
      await ctx.dataSource.query(
        `UPDATE refresh_tokens SET expires_at = now() - interval '1 minute' WHERE user_id = $1`,
        [user.id],
      );
      await expectMessages(
        () => refresh(refreshToken),
        401,
        'Refresh token expired',
        'انتهت صلاحية رمز التحديث',
      );
    });

    it('used twice', async () => {
      const answers: string[] = [];
      for (const language of ['en', 'ar']) {
        const { refreshToken } = await tokensFor(ctx, user);
        await refresh(refreshToken).expect(201);
        const res = await refresh(refreshToken)
          .set('Accept-Language', language)
          .expect(401);
        answers.push((res.body as { message: string }).message);
      }
      expect(answers).toEqual([
        'Refresh token reused',
        'تم استخدام رمز التحديث من قبل',
      ]);
    });
  });

  describe('access tokens', () => {
    it.each([
      [
        'expired',
        () => signed({ sub: user.id, iat: 1, exp: 2 }),
        'token expired',
        'انتهت صلاحية رمز الدخول',
      ],
      ['malformed', () => 'a.b.c', 'malformed token', 'رمز الدخول غير صالح'],
      [
        'badly signed',
        () => `${signed({ sub: user.id }).slice(0, -8)}AAAAAAA8`,
        'invalid signature',
        'توقيع رمز الدخول غير صالح',
      ],
      [
        'of another algorithm',
        () => signed({ sub: user.id }, { alg: 'none' }),
        'unsupported algorithm',
        'خوارزمية رمز الدخول غير مدعومة',
      ],
      [
        'with an unknown critical header',
        () => signed({ sub: user.id }, { alg: 'HS256', crit: ['x'] }),
        'unsupported critical header',
        'ترويسة رمز الدخول غير مدعومة',
      ],
      [
        'not valid yet',
        () =>
          signed({
            sub: user.id,
            iat: nowSeconds(),
            nbf: nowSeconds() + 3600,
            exp: nowSeconds() + 7200,
          }),
        'token not yet valid',
        'رمز الدخول غير صالح بعد',
      ],
      [
        'issued in the future',
        () =>
          signed({
            sub: user.id,
            iat: nowSeconds() + 3600,
            exp: nowSeconds() + 7200,
          }),
        'token issued in the future',
        'تاريخ إصدار رمز الدخول في المستقبل',
      ],
    ])('%s', (_label, token, english, arabic) =>
      expectMessages(() => withAccessToken(token()), 401, english, arabic),
    );
  });

  describe('request bodies and paths', () => {
    it.each([
      [
        'a body over the size limit',
        () => logIn(JSON.stringify({ email: 'x'.repeat(200_000) }), JSON_TYPE),
        413,
        'request entity too large',
        'حجم الطلب أكبر من المسموح به',
      ],
      [
        'too many form fields',
        () =>
          logIn(Array.from({ length: 1001 }, (_, i) => `f${i}=1`).join('&'), {
            'Content-Type': 'application/x-www-form-urlencoded',
          }),
        413,
        'too many parameters',
        'عدد الحقول أكبر من المسموح به',
      ],
      [
        'an unsupported charset',
        () =>
          logIn('{}', { 'Content-Type': 'application/json; charset=latin1' }),
        415,
        'unsupported charset "LATIN1"',
        'ترميز الأحرف "LATIN1" غير مدعوم',
      ],
      [
        'an unsupported content encoding',
        () => logIn('{}', { ...JSON_TYPE, 'Content-Encoding': 'rot13' }),
        415,
        'unsupported content encoding "rot13"',
        'ضغط المحتوى "rot13" غير مدعوم',
      ],
      [
        'a body that is not the gzip it claims',
        () => logIn('{}', { ...JSON_TYPE, 'Content-Encoding': 'gzip' }),
        400,
        'Bad Request',
        'طلب غير صالح',
      ],
      [
        'form fields nested too deep',
        () =>
          logIn(`a${'[b]'.repeat(40)}=1`, {
            'Content-Type': 'application/x-www-form-urlencoded',
          }),
        400,
        'Bad Request',
        'طلب غير صالح',
      ],
    ] as const)('%s', (_label, send, status, english, arabic) =>
      expectMessages(send, status, english, arabic),
    );

    it('a truncated gzip body', async () => {
      const res = await http()
        .post('/api/v1/auth/log-in')
        .set({ ...JSON_TYPE, 'Content-Encoding': 'gzip' })
        .serialize((body: Buffer) => body as unknown as string)
        .send(gzipSync('{"email":"a@b.test"}').subarray(0, 20))
        .expect(400);
      expect((res.body as { message: string }).message).toBe('Bad Request');
    });

    it('a path that cannot be decoded', () =>
      expectMessages(
        () => http().get('/api/v1/companies/%FF'),
        400,
        "Failed to decode param '%FF'",
        "تعذر فك ترميز القيمة '%FF' في المسار",
      ));
  });
});
