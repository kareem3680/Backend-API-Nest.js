import { ConfigService } from '@nestjs/config';
import axios, { AxiosError, AxiosHeaders } from 'axios';
import { EmailRejectedError, EmailService } from './email.service.js';

const responseError = (status: number) =>
  new AxiosError('failed', 'ERR_BAD_RESPONSE', undefined, undefined, {
    status,
    statusText: '',
    data: {},
    headers: {},
    config: { headers: new AxiosHeaders() },
  });

describe('EmailService', () => {
  let service: EmailService;
  let post: ReturnType<typeof vi.spyOn>;
  const send = () =>
    service.sendEmail({ email: 'a@example.com', subject: 'Hi', message: 'x' });

  beforeEach(() => {
    post = vi.spyOn(axios, 'post');
    service = new EmailService({
      get: (_key: string, fallback: string) => fallback,
    } as unknown as ConfigService);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends with a timeout and the caller signal', async () => {
    post.mockResolvedValue({});
    const signal = new AbortController().signal;

    await service.sendEmail({
      email: 'a@example.com',
      subject: 'Hi',
      message: 'x',
      signal,
    });

    expect(post.mock.calls[0][2]).toMatchObject({ timeout: 10_000, signal });
  });

  it('reports a rejected email as permanent', async () => {
    post.mockRejectedValue(responseError(400));

    await expect(send()).rejects.toBeInstanceOf(EmailRejectedError);
  });

  it.each([429, 500])('reports a %i as retryable', async (status) => {
    post.mockRejectedValue(responseError(status));

    await expect(send()).rejects.not.toBeInstanceOf(EmailRejectedError);
  });
});
