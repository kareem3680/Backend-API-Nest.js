# Testing

This file covers the test strategy, how to run the tests, and the Postman collection.

| Kind       | Files                       | Needs                | Command            |
| ---------- | --------------------------- | -------------------- | ------------------ |
| Unit       | `*.spec.ts` beside the code | Nothing              | `npm test`         |
| End-to-end | `test/*.e2e-spec.ts`        | PostgreSQL and Redis | `npm run test:e2e` |

Both run on Vitest, in UTC. `TEST_TZ` runs them in another zone, which must give the same results:

```bash
TEST_TZ=Africa/Cairo npm test
```

The date tests include the days daylight saving time starts and ends in Cairo. `npm run test:watch` reruns unit tests on change, and `npm run test:cov` adds a coverage report.

## End-to-end tests

They need a disposable PostgreSQL and Redis:

```bash
docker run -d --rm --name api-e2e-pg -e POSTGRES_USER=e2e -e POSTGRES_PASSWORD=e2e -e POSTGRES_DB=e2e -p 127.0.0.1:55432:5432 postgres:17-alpine
docker run -d --rm --name api-e2e-redis -p 127.0.0.1:56379:6379 redis:7-alpine
npm run test:e2e
docker stop api-e2e-pg api-e2e-redis
```

Never point them at a shared or production database: they apply the migrations at startup and write test data.

- They never read `.env`. `test/setup-e2e.ts` sets the environment. Override the services with `E2E_DATABASE_URL` and `E2E_REDIS_URL`.
- Emails are captured in memory by `InMemoryMailTransport` (`ctx.mailbox`). Push and telemetry are off.
- The outbox relay runs as in production, so tests wait for background delivery. The first app of each test file starts with an empty `nest_outbox.messages`, so messages another file left undelivered never reach its mailbox.
- Each test file creates the data it needs, so any file runs alone on an empty database.
- `test/e2e-app.ts` starts the app and creates companies, users and notifications for the tests.

## What the main suites guard

| Suite                                                      | Guards                                                                        |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `test/authorization.e2e-spec.ts`                           | Every route, called as a guest, a user, an admin and the super admin          |
| `test/isolation.e2e-spec.ts`                               | Token use, query injection, account rules and isolation between companies     |
| `test/account-lifecycle.e2e-spec.ts`                       | Deactivated accounts, role changes and account creation rules                 |
| `test/session-ending.e2e-spec.ts`                          | Log-out, password changes and deactivation end every session at once          |
| `test/password-attempts.e2e-spec.ts`                       | The limit on password guessing                                                |
| `test/push-device.e2e-spec.ts`                             | Registering a push device                                                     |
| `test/notification-socket.e2e-spec.ts`                     | Marking as read over the socket                                               |
| `test/invalid-input.e2e-spec.ts`                           | Input the database would refuse answers `400`                                 |
| `test/library-errors.e2e-spec.ts`                          | Errors raised by packages, in English and Arabic                              |
| `test/profile.e2e-spec.ts`                                 | Clearing, keeping and refusing profile fields                                 |
| `test/verification-tokens.e2e-spec.ts`                     | Password reset and email change                                               |
| `test/list-filters.e2e-spec.ts`                            | Filters, paging order, search and refused input on every list                 |
| `test/data-integrity.e2e-spec.ts`                          | Read state per recipient, company suspension and user creation                |
| `test/outbox.e2e-spec.ts`, `test/dead-letters.e2e-spec.ts` | Background delivery and dead letters                                          |
| `test/cors.e2e-spec.ts`                                    | Allowed origins for HTTP and Socket.io                                        |
| `test/socket-rate-limit.e2e-spec.ts`                       | One rate limit for every client socket event                                  |
| `test/multi-instance.e2e-spec.ts`                          | Sockets and rate limits across instances                                      |
| `test/log-secrets.e2e-spec.ts`                             | No secrets in the logs, malformed JSON included                               |
| `test/*-migration.e2e-spec.ts`                             | Data migrations                                                               |
| `test/lock-store.e2e-spec.ts`                              | The lock store contract of `@nestjs/locks` (about 30 seconds of real waiting) |

When you add a route, declare its permission and add it to the matrix in `test/authorization.e2e-spec.ts`. The suite fails when a route or socket handler declares none, or when a route is missing from the matrix.

## Code checks

```bash
npm run lint     # oxlint with type information
npm run format   # prettier on src and test
```

## Continuous integration

`.github/workflows/ci.yml` runs on every pull request and every push to `main`: type check, lint, format check, build, unit tests and `npm audit`, then the unit and end-to-end tests with PostgreSQL and Redis containers, once in UTC and once in Africa/Cairo. It uses no secrets and deploys nothing.

## Postman

`Multi-Tenant API postgreSQL.postman_collection.json` covers every route.

1. Create an environment with `MainHost` (for example `http://localhost:8000`), `EMAIL` and `PASSWORD`. Keep the credentials in the environment, never in the collection.
2. Run **Log-In**. It stores `JWT` and `REFRESH_TOKEN` in the environment.
3. Run the requests that create records first. They store the ids that later requests use:

| Request                                  | Sets                 |
| ---------------------------------------- | -------------------- |
| Create Company                           | `{{companyId}}`      |
| Create User                              | `{{userId}}`         |
| Create Notification, Send Notification   | `{{notificationId}}` |
| Get Dead Letters (the first in the list) | `{{deadLetterId}}`   |

Every request sends `Accept-Language: {{language}}`. The collection variable `language` is `en`. Set it to `ar` for Arabic, or define `language` in your environment, which takes precedence.

The codes sent by email, the new email, the new password and the push token are collection variables: fill in `emailCode`, `resetCode`, `newEmail`, `newPassword` and `fcmToken` before the requests that use them.

## Related files

- [api.md](api.md): request and response details
- [secur.md](secur.md): the rules these tests check
- [deployment.md](deployment.md#local-stack-with-compose): running the whole stack locally
