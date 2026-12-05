import { Injectable } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import {
  InMemoryMailTransport,
  MailError,
  MailTransport,
  type Mailable,
} from '@nestjs/mail';
import { NonRetryableMessageError } from '@nestjs/outbox';
import { EmailModule } from './email.module.js';
import { EmailSender } from './email-sender.service.js';
import { AppMetrics } from '../observability/app-metrics.service.js';
import { ObservabilityModule } from '../observability/observability.module.js';

@Injectable()
class GreetingMail implements Mailable<{ name: string }> {
  render({ name }: { name: string }) {
    return {
      subject: 'Hello',
      template: 'welcome',
      context: { brand: 'Brand <&>', name },
    };
  }
}

describe('EmailSender', () => {
  let mailbox: InMemoryMailTransport;
  let sender: EmailSender;
  let metrics: { emails: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    mailbox = new InMemoryMailTransport();
    metrics = { emails: vi.fn() };
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        ObservabilityModule,
        EmailModule,
      ],
      providers: [GreetingMail],
    })
      .overrideProvider(MailTransport)
      .useValue(mailbox)
      .overrideProvider(AppMetrics)
      .useValue(metrics)
      .compile();
    sender = moduleRef.get(EmailSender);
  });

  it('renders the template in the layout, escaping the data', async () => {
    await sender.send('welcome', GreetingMail, {
      to: 'a@example.com',
      data: { name: '<script>x</script>' },
    });

    const mail = mailbox.assertSent({ to: 'a@example.com', subject: 'Hello' });
    expect(mail.html).toContain('&lt;script&gt;x&lt;/script&gt;');
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('Brand &lt;&amp;&gt;');
    expect(mail.text).toContain('Hello <script>x</script>');
    expect(metrics.emails).toHaveBeenCalledWith('welcome', 'sent');
  });

  it('dead-letters a permanent failure without quoting the server reply', async () => {
    mailbox.failNext(
      new MailError('550 <a@example.com> unknown', {
        permanent: true,
        code: 550,
      }),
    );

    const error = await sender
      .send('welcome', GreetingMail, {
        to: 'a@example.com',
        data: { name: 'Ann' },
      })
      .then(
        () => new Error('sent'),
        (caught: unknown) => caught as Error,
      );

    expect(error).toBeInstanceOf(NonRetryableMessageError);
    expect(error.message).toBe('Email rejected: MailError 550');
    expect(metrics.emails).toHaveBeenCalledWith('welcome', 'rejected');
  });

  it('lets a transient failure be retried, in one attempt per delivery', async () => {
    mailbox.failNext(
      new MailError('421 try later', { permanent: false, code: 421 }),
    );

    const error = await sender
      .send('reset-code', GreetingMail, {
        to: 'a@example.com',
        data: { name: 'Ann' },
      })
      .then(
        () => new Error('sent'),
        (caught: unknown) => caught as Error,
      );

    expect(error).not.toBeInstanceOf(NonRetryableMessageError);
    expect(error.message).toBe('Email not sent: MailError 421');
    expect(mailbox.mails).toHaveLength(0);
    expect(metrics.emails).toHaveBeenCalledWith('reset-code', 'failed');
  });
});
