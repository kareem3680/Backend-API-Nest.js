import request from 'supertest';
import {
  createCompany,
  createE2eApp,
  createUser,
  E2eContext,
  tokensFor,
  waitFor,
} from './e2e-app.js';
import { User } from '../src/modules/identity/entities/user.entity.js';

describe('Translations (e2e)', () => {
  let ctx: E2eContext;
  let user: User;
  let accessToken: string;

  const api = (path: string) => `/api/v1${path}`;
  const server = () => ctx.app.getHttpServer();

  beforeAll(async () => {
    ctx = await createE2eApp();
    const company = await createCompany(ctx, 'i18n');
    user = await createUser(ctx, 'i18n-user', 'user', company.id);
    ({ accessToken } = await tokensFor(ctx, user));
  });

  afterAll(async () => {
    await ctx?.app.close();
  });

  it('answers in English without Accept-Language, as before', async () => {
    const res = await request(server())
      .post(api('/auth/log-in'))
      .send({ email: user.email, password: 'Wrong-passw0rd' })
      .expect(401);

    expect(res.body.message).toBe('Invalid credentials');
    expect(res.headers['content-language']).toBe('en');
    expect(res.headers.vary).toMatch(/Accept-Language/i);
  });

  it('answers in Arabic for ar and its regional variants', async () => {
    for (const language of ['ar', 'ar-EG', 'fr;q=0.9, ar;q=0.8']) {
      const res = await request(server())
        .post(api('/auth/log-in'))
        .set('Accept-Language', language)
        .send({ email: user.email, password: 'Wrong-passw0rd' })
        .expect(401);

      expect(res.body.message, language).toBe('بيانات الدخول غير صحيحة');
      expect(res.headers['content-language'], language).toBe('ar');
    }
  });

  it('falls back to English for an unsupported language', async () => {
    const res = await request(server())
      .post(api('/auth/log-in'))
      .set('Accept-Language', 'fr-FR')
      .send({ email: user.email, password: 'Wrong-passw0rd' })
      .expect(401);

    expect(res.body.message).toBe('Invalid credentials');
  });

  it('translates validation errors, keeping English unchanged', async () => {
    const send = (language?: string) => {
      const req = request(server())
        .post(api('/forget-password/verify-reset-code'))
        .send({ email: 'not-an-email', resetCode: '12', extra: 1 });
      return (language ? req.set('Accept-Language', language) : req).expect(
        400,
      );
    };

    const english = await send();
    expect(english.body.message).toBe(
      'property extra should not exist, email must be an email, resetCode must be a 6-digit code',
    );

    const arabic = await send('ar');
    expect(arabic.body.message).toBe(
      'الحقل extra غير مسموح به, يجب أن يكون email بريدًا إلكترونيًا صالحًا, يجب أن يكون resetCode رمزًا من 6 أرقام',
    );
  });

  it('translates success messages and framework errors', async () => {
    const sent = await request(server())
      .post(api('/forget-password/send-reset-code'))
      .set('Accept-Language', 'ar')
      .send({ email: 'nobody@nowhere.test' })
      .expect(201);
    expect(sent.body.message).toBe(
      'تم إرسال رمز إعادة التعيين إلى بريدك الإلكتروني',
    );

    const unauthorized = await request(server())
      .get(api('/profile/me'))
      .set('Accept-Language', 'ar')
      .expect(401);
    expect(unauthorized.body.message).toBe('غير مصرّح');

    const badId = await request(server())
      .get(api('/notifications/mark/not-a-uuid'))
      .set('Authorization', `Bearer ${accessToken}`)
      .set('Accept-Language', 'ar')
      .expect(404);
    expect(badId.body.message).toBe(
      'المسار GET /api/v1/notifications/mark/not-a-uuid غير موجود',
    );

    const english = await request(server())
      .get(api('/no-such-route'))
      .expect(404);
    expect(english.body.message).toBe('Cannot GET /api/v1/no-such-route');
  });

  it('sends the reset code in the language of the request', async () => {
    const arabicUser = await createUser(ctx, 'i18n-ar', 'user', null);

    await request(server())
      .post(api('/forget-password/send-reset-code'))
      .set('Accept-Language', 'ar-SA')
      .send({ email: arabicUser.email })
      .expect(201);

    const mail = await waitFor(() =>
      Promise.resolve(ctx.mailbox.find({ to: arabicUser.email! })),
    );
    expect(mail.subject).toBe('إعادة تعيين كلمة المرور');
    expect(mail.locale).toBe('ar');
    expect(mail.html).toContain('dir="rtl"');
    const code = /(\d{6})/.exec(mail.text!)![1];

    await request(server())
      .post(api('/forget-password/verify-reset-code'))
      .send({ email: arabicUser.email, resetCode: code })
      .expect(201);
  });
});
