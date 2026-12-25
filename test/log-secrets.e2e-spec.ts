import request from 'supertest';
import { User } from '../src/modules/identity/entities/user.entity.js';
import { CacheService } from '../src/shared/cache/cache.service.js';
import {
  createCompany,
  createE2eApp,
  createUser,
  E2eContext,
  resetRateLimits,
  tokensFor,
  waitFor,
} from './e2e-app.js';

// Runs both flows, failures included, with every log level on, and reads what the process
// wrote: no code, token, password or secret may appear in it.
describe('Secrets stay out of the logs (e2e)', () => {
  let ctx: E2eContext;
  let output = '';
  const restore: (() => void)[] = [];
  const secrets: string[] = [];

  const api = (path: string) => `/api/v1${path}`;
  const http = () => request(ctx.app.getHttpServer());
  const codeIn = (text: string) => /(\d{6})/.exec(text)![1];
  const keep = (...values: string[]) => (secrets.push(...values), values[0]);
  const lastMail = (to: string, template: string) =>
    waitFor(() => Promise.resolve(ctx.mailbox.find({ to, template })));
  const limitsOff = () => resetRateLimits(ctx.app.get(CacheService));
  const wrongCode = (code: string) => (code === '000000' ? '111111' : '000000');

  beforeAll(async () => {
    // winston writes to console._stdout/_stderr, which Vitest replaces with streams of its own.
    const { _stdout, _stderr } = console as unknown as Record<
      '_stdout' | '_stderr',
      NodeJS.WriteStream | undefined
    >;
    const streams = new Set(
      [process.stdout, process.stderr, _stdout, _stderr].filter(
        (stream): stream is NodeJS.WriteStream => stream !== undefined,
      ),
    );
    for (const stream of streams) {
      const write = stream.write.bind(stream);
      stream.write = ((chunk: string | Uint8Array, ...rest: never[]) => {
        output +=
          typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString();
        return write(chunk, ...rest);
      }) as typeof stream.write;
      restore.push(() => (stream.write = write));
    }
    ctx = await createE2eApp({ LOG_LEVEL: 'debug' });
    keep(process.env.OTP_HMAC_SECRET!, process.env.JWT_SECRET!);
  });

  afterAll(async () => {
    await ctx?.app.close();
    restore.forEach((undo) => undo());
  });

  it('logs neither codes, tokens, passwords nor secrets during a password reset', async () => {
    const company = await createCompany(ctx, 'log-secrets');
    const user: User = await createUser(ctx, 'log-reset', 'user', company.id);
    keep('Passw0rd');
    const send = () =>
      http()
        .post(api('/forget-password/send-reset-code'))
        .send({ email: user.email });
    const verify = (resetCode: string) =>
      http()
        .post(api('/forget-password/verify-reset-code'))
        .send({ email: user.email, resetCode });
    const reset = (verificationToken: string, password: string) =>
      http().put(api('/forget-password/reset-password')).send({
        email: user.email,
        verificationToken,
        newPassword: password,
        confirmNewPassword: password,
      });

    await send().expect(201);
    const burned = keep(
      codeIn((await lastMail(user.email!, 'reset-code')).text!),
    );
    for (let i = 0; i < 5; i++) {
      await verify(wrongCode(burned)).expect(401);
    }
    await limitsOff();
    await verify(burned).expect(401);
    await ctx.dataSource.query(
      `UPDATE verification_requests SET requested_at = requested_at - interval '3 minutes' WHERE user_id = $1`,
      [user.id],
    );
    const seen = ctx.mailbox.filter({
      to: user.email!,
      template: 'reset-code',
    }).length;
    await send().expect(201);
    const mail = await waitFor(() =>
      Promise.resolve(
        ctx.mailbox.filter({ to: user.email!, template: 'reset-code' })[seen],
      ),
    );
    const code = keep(codeIn(mail.text!));
    await limitsOff();
    const token = keep(
      ((await verify(code).expect(201)).body as { verificationToken: string })
        .verificationToken,
    );
    await reset(keep('x'.repeat(43)), keep('Wrong-Passw0rd1')).expect(400);
    await reset(token, keep('Reset-Passw0rd1')).expect(200);
    await reset(token, keep('Again-Passw0rd1')).expect(400);
    const tokens = (
      await http()
        .post(api('/auth/log-in'))
        .send({ email: user.email, password: 'Reset-Passw0rd1' })
        .expect(201)
    ).body as { data: { accessToken: string; refreshToken: string } };
    keep(tokens.data.accessToken, tokens.data.refreshToken);

    expect(output).toContain('Reset code requested');
    expect(output).toContain('Code invalidated after failed attempts');
    expect(output).toContain('Password reset successful');
  });

  it('logs neither codes, tokens, passwords nor secrets during an email change', async () => {
    await limitsOff();
    const company = await createCompany(ctx, 'log-secrets-email');
    const user = await createUser(ctx, 'log-email', 'user', company.id);
    const { accessToken, refreshToken } = await tokensFor(ctx, user);
    keep(accessToken, refreshToken);
    const auth = { Authorization: `Bearer ${accessToken}` };
    const target = `log-email-${Date.now()}@new.test`;
    const requestChange = (currentPassword: string) =>
      http()
        .post(api('/profile/me/send-email-code'))
        .set(auth)
        .send({ newEmail: target, currentPassword });
    const verify = (code: string) =>
      http()
        .post(api('/profile/me/verify-email-code'))
        .set(auth)
        .send({ code });
    const change = (verificationToken: string) =>
      http()
        .put(api('/profile/me/change-email'))
        .set(auth)
        .send({ verificationToken });

    await requestChange(keep('Wrong-Passw0rd2')).expect(401);
    await requestChange('Passw0rd').expect(201);
    const code = keep(
      codeIn((await lastMail(target, 'email-change-code')).text!),
    );
    await verify(wrongCode(code)).expect(401);
    await change(keep('y'.repeat(43))).expect(400);
    const token = keep(
      ((await verify(code).expect(201)).body as { verificationToken: string })
        .verificationToken,
    );
    await change(token).expect(200);
    await change(token).expect(400);
    await lastMail(user.email!, 'email-changed');

    expect(output).toContain('Email change code requested');
    expect(output).toContain('Email change code sent');
    expect(output).toContain('Email changed');
  });

  it('neither logs nor answers any part of a body that is not valid JSON', async () => {
    const LONG = 'long-body-secret-'.repeat(40);
    const answers: string[] = [];
    for (const [body, ...parts] of [
      ['zqx', 'zqx'],
      ['"zqxshort"', 'zqxshort'],
      ['{zqxkey', 'zqxkey'],
      ['{"password":Hunter2zq}', 'Hunter2zq'],
      ['{"password":"Hunter3zq"', 'Hunter3zq'],
      ['{"password":"Hunter4zq",}', 'Hunter4zq'],
      ['{"password":"Hunter5zq"} tail6zq', 'Hunter5zq', 'tail6zq'],
      ['{"password":"Hunter7zq\n"}', 'Hunter7zq'],
      ['{"password":"Hunter8zq\\x"}', 'Hunter8zq'],
      [`{"password":"${LONG}" "${LONG}"}`, 'long-body-secret'],
      [`${LONG}{`, 'long-body-secret'],
      [`{"a":"${LONG}","token":eyJhbGciOi.zq}`, 'eyJhbGciOi', 'long-body'],
    ]) {
      const res = await http()
        .post(api('/auth/refresh'))
        .set('Content-Type', 'application/json')
        .send(body)
        .expect(400);
      expect((res.body as { message: string }).message).toBe('Bad Request');
      answers.push(res.text);
      for (const part of parts) {
        expect(answers.join('\n').includes(part), part).toBe(false);
      }
      keep(...parts);
    }
    expect(output).toContain('400 - Bad Request');
  });

  it('wrote none of the values used', () => {
    expect(output.length).toBeGreaterThan(0);
    for (const secret of secrets) {
      expect(output.includes(secret), `a secret value was logged`).toBe(false);
    }
  });
});
