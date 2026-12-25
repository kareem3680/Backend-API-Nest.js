# Background work

This file covers work that runs outside a request: the outbox, notification delivery, emails, scheduled jobs and dead letters.

## Outbox

Work that must happen after a database change uses a transactional outbox (`@nestjs/outbox`, `src/shared/outbox`). The message is written in the same transaction as the change. A relay in each instance publishes it after commit, usually within a second.

| Topic                                 | Written by                                                       | Consumers                                  |
| ------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------ |
| `notification.created`                | `POST /notifications/send`                                       | `notification-socket`, `notification-push` |
| `user.created`                        | `POST /admin-dashboard`                                          | `welcome-email`                            |
| `password.reset-code-requested`       | `POST /forget-password/send-reset-code` and `/resend-reset-code` | `reset-code-email`                         |
| `profile.email-change-code-requested` | `POST /profile/me/send-email-code`                               | `email-change-code-email`                  |
| `profile.email-changed`               | `PUT /profile/me/change-email`                                   | `email-changed-email`                      |

- Messages carry ids and options such as the language. Consumers load the record and the recipients from the database. `profile.email-changed` also carries the old address, because the database no longer has it after the change.
- One-time codes are never written to the outbox. The consumer generates them.
- A failed message is retried up to 20 times with growing delays, then moved to the dead letters.
- Delivery is at least once.

## Notification delivery

| Channel   | For                           | Consumer              |
| --------- | ----------------------------- | --------------------- |
| Socket.io | Connected users, in real time | `notification-socket` |
| FCM       | Push notifications to devices | `notification-push`   |

- Both consumers are in `src/modules/notifications/consumers/notification-delivery.consumer.ts`.
- `POST /notifications` only saves the notification. `POST /notifications/send` saves it and queues delivery.
- Only accounts that can sign in receive anything. Deactivated users and members of a suspended company get no event and no push.
- FCM sends go out in batches of 500. A device token is removed only when FCM reports it as unregistered or invalid.
- A failed push is logged and counted, not retried, so devices that already got it are not notified twice.
- Without Firebase credentials push is off, and sockets still deliver.

## Emails

Emails are sent with `@nestjs/mail`, only from outbox consumers, through `src/shared/email/email-sender.service.ts`.

| Email             | Language                                          |
| ----------------- | ------------------------------------------------- |
| Welcome           | The language of the request that created the user |
| Reset code        | The language of the request                       |
| Email-change code | The language of the request                       |
| Email changed     | The language of the request                       |

- Each send is one attempt. The outbox is the only retry layer.
- An email the mail server refuses for good (an SMTP 5xx reply, a bad address or template) goes straight to the dead letters.
- `MAIL_TRANSPORT=smtp` sends through `SMTP_URL`. `MAIL_TRANSPORT=log` only logs the recipient and subject, and is refused in production.
- Any SMTP provider works, such as Amazon SES, Postmark, SendGrid, Resend or Brevo.

### Templates

Templates are in `src/shared/email/templates`. Each email has an `.html` and a `.txt` part inside a shared `layout.html`. Arabic versions end in `.ar.html` and `.ar.txt` and use the right-to-left `layout.ar.html`.

- Values are HTML-escaped.
- The HTML uses tables and inline styles for mail clients, and narrows to one column on phones.
- The build copies the templates to `dist`.
- To preview a change, render the mail with `Mailer.render`, as `src/modules/identity/password/mails/reset-code.mail.spec.ts` does, and open the HTML in a browser.

## Scheduled jobs

Jobs use `@nestjs/schedule`. Each runs on one instance at a time and never overlaps, through `@nestjs/locks` with locks in the `locks` table.

| Job                      | When            | What                                                                                                                                           |
| ------------------------ | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `notification-retention` | 03:00 UTC daily | Deletes notifications older than 90 days, read or unread, 1,000 per statement (`src/modules/notifications/jobs/notification-retention.job.ts`) |
| `outbox-housekeeping`    | 03:00 UTC daily | Deletes outbox inbox entries older than 30 days and dead letters older than 14 days (`src/shared/outbox/outbox-housekeeping.job.ts`)           |

## Dead letters

A message that runs out of retries, or fails for good, moves to `nest_outbox.dead_letters`. A `super-admin` can list, read and requeue them through the [dead-letter endpoints](api.md#dead-letters).

Requeueing gives the message a fresh retry budget and keeps its id, so a consumer that already processed it skips it.

## Related files

- [api.md](api.md): notification and dead-letter requests
- [database.md](database.md): the `nest_outbox` schema and `locks` table
- [deployment.md](deployment.md#metrics): the metrics to alert on
- [decisions.md](decisions.md): why the outbox is used
