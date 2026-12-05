# Production Audit Report

Audit of the multi-tenant NestJS API on branch `audit/stages-a-b`: stages A to H, then a final polish in phases P0 to P9 that cleared the backlog. 56 commits, not pushed or merged. Each stage and phase was reviewed and approved before the next one started. Every finding and its history is in [AUDIT_BACKLOG.md](AUDIT_BACKLOG.md).

## A. Executive summary

**Condition before the audit.** The project did not build: runtime dependencies were missing from `package.json` and the imports were not valid ESM. Once it built, Stage B found:

- 4 critical issues: admin scope, privilege escalation through a role update, password-reset account takeover, and SQL injection through `sort`.
- 6 high issues, among them token confusion, shared notification read state, unauthenticated WebSocket CORS, a JWT secret fallback, and a schema built with `synchronize`.
- Several medium issues, among them a cache that never worked and personal data in logs.

**Condition now.**

- Every finding is resolved, except two accepted by design (E-04, at-least-once push and email) and three that wait on upstream releases or are informational (G-01, G-06, G-07).
- Authentication and permissions run on the first-party `@nestjs/authentication` and `@nestjs/authorization` packages.
- The schema is managed by 8 TypeORM migrations. Lists that were JSON columns are now tables, with foreign keys, and only one `super-admin` can exist.
- Notification delivery and all emails go through a transactional outbox (`@nestjs/outbox`); email uses `@nestjs/mail` over SMTP, and Brevo is gone.
- Responses are in English or Arabic, by `Accept-Language` (`@nestjs/i18n`).
- Several instances can run side by side: socket events, rate-limit counters and the cache are shared through Redis, and scheduled jobs run on one instance (`@nestjs/locks`).
- Logs go to stdout without personal data, and telemetry goes to NestJS Observe, including a counter of failed outbox deliveries.
- Liveness and readiness probes exist, the Docker image runs as non-root, and the database certificate is verified.

**Architecture.** The modular structure was kept: `src/common`, `src/config`, `src/database`, `src/i18n`, `src/shared` and `src/modules/{identity,notifications}`. Tenancy is by company:

- `companyId` comes from the user record, which is loaded on every request.
- `super-admin` and `admin` are global roles (owner decision). A global sender of a role notification names the company (C-01).

**Production readiness.** Ready for one or more instances behind a reverse proxy, once:

1. The P6 migrations are applied to the target database (Supabase: pending, after the owner's review of this report).
2. `NODE_ENV=production`, `DB_SSL_CA` (Supabase's CA certificate), `SMTP_URL` and `MAIL_FROM` are set on the server.
3. `TRUST_PROXY` matches the proxies in front of the app (H-03).

**Remaining risks.**

- A wrong `TRUST_PROXY` lets clients bypass the rate limits (H-03); `true` is refused, the right value is the deployment's choice.
- Push and email are delivered at least once (E-04).
- Not verified: behaviour under production load, and the Observe dashboard contents (left to the owner).

## B. Audit findings

Severity at discovery. "Resolved" means fixed and covered by tests unless noted otherwise.

### Stage B (initial security and integrity review)

| ID   | Severity | Module                     | Finding and root cause                                                                                           | Resolution                                                                                                                                       |
| ---- | -------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| B-01 | Critical | identity                   | Admins were not scoped to a tenant while the README said they were.                                              | Owner decision: admins stay global; the README and the permissions were made consistent (only `super-admin` manages admins).                     |
| B-02 | Critical | identity / admin-dashboard | Privilege escalation: an admin could change roles, including granting `admin` or editing the super admin.        | `UserManagementPolicy`: only `super-admin` grants `admin` or manages admin accounts; nobody manages their own account.                           |
| B-03 | Critical | identity / password        | Password-reset takeover: the code was verified without the email, so any valid code could reset another account. | Verify takes `{ email, resetCode }`; 5 wrong attempts void the code; cooldown and hourly cap; `randomInt` codes; same answer for unknown emails. |
| B-04 | Critical | common / ApiFeatures       | SQL injection through `sort` (and crafted filter keys) built into the query.                                     | Sort, select and filter are allowlisted from entity metadata; secret columns are refused; `limit` is capped at 100.                              |
| B-05 | High     | identity / auth            | Token confusion: refresh tokens were accepted as bearer tokens.                                                  | `@nestjs/authentication`: JWT access tokens, opaque rotating refresh tokens with theft detection.                                                |
| B-06 | High     | notifications / FCM        | A device push token stayed with the previous user after another user signed in on that device.                   | The token moves to the user who signs in (one owner per token, enforced by the `user_fcm_tokens` primary key since P6).                          |
| B-07 | High     | notifications              | Read state was shared: one recipient reading a role notification marked it read for everyone.                    | Per-recipient `notification_reads` table, backfilled by migration.                                                                               |
| B-08 | High     | socket                     | WebSocket CORS `*` and weak handshake checks.                                                                    | `ALLOWED_ORIGINS`, access token only, session re-checked per message, sockets closed on log-out, deactivation and password change.               |
| B-09 | High     | config                     | `JWT_SECRET` had a hard-coded fallback.                                                                          | Required; `@nestjs/authentication` refuses keys under 32 bytes.                                                                                  |
| B-10 | High     | database                   | Schema built by `synchronize`, which can drop columns.                                                           | `synchronize: false`; 8 migrations; the initial one adopts an existing schema.                                                                   |
| B-11 | Medium   | notifications / cache      | Cache invalidation never matched the stored keys.                                                                | Versioned keys per user and company; Redis is the store since G-02.                                                                              |
| B-12 | Medium   | identity                   | Weak rate limits and account enumeration on reset.                                                               | Log-in 10/min, reset routes 5/min, enumeration-safe answers in the same time (P0-01).                                                            |
| B-13 | Medium   | logging                    | Emails, IPs, user agents and query strings in logs.                                                              | Removed in F; logs carry ids only.                                                                                                               |
| B-14 | Medium   | FCM / email                | Tokens dropped on any FCM error; no email timeout; development can send real email.                              | Invalid tokens only, atomically. P3: `@nestjs/mail`; development logs mail (`MAIL_TRANSPORT=log`), production requires SMTP; bounded timeouts.   |
| B-15 | Medium   | companies                  | Suspension rewrote `users.active`; delete was not atomic.                                                        | Suspension enforced through `companies.active` at every check; delete in one transaction.                                                        |
| B-16 | Medium   | users                      | Job ids could collide under concurrent creation.                                                                 | Allocation serialized per company with a row lock (tested concurrently).                                                                         |
| B-17 | Medium   | process / socket           | `process.exit` on `unhandledRejection`; no socket.io Redis adapter.                                              | A crash closes the app (at most 5 s) and exits 1 (F); `@socket.io/redis-adapter` (P5).                                                           |
| B-18 | Medium   | common                     | Dead modules, guards, DTOs and `@nestjs/jwt`.                                                                    | Removed in D5, and the remaining dead code in P8 (33 files deleted over the audit).                                                              |
| B-L1 | Low      | companies                  | No `ParseUUIDPipe` on `GET /companies/:companyId/users`: `not-a-uuid` answers 500.                               | P1: `400`.                                                                                                                                       |
| B-L2 | Low      | profile                    | `name` allows 32 characters, the column 30.                                                                      | P1: 30 characters.                                                                                                                               |
| B-L3 | Low      | notifications              | `toRole` values not validated against the roles.                                                                 | P1: each value must be a known role.                                                                                                             |
| B-L4 | Low      | identity                   | bcrypt cost 8.                                                                                                   | scrypt (`PasswordHasher`); bcrypt removed in P6 (D-04).                                                                                          |

### Found in later stages and the final polish

| ID    | Severity | Finding                                                                                                 | Status                                                                                |
| ----- | -------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| C-01  | Medium   | Role notifications sent by global roles reached nobody (`companyId` was null).                          | Resolved in P6 (owner decision): the sender names the company; without it `400`.      |
| C-02  | Low      | `GET /notifications` refused the generic filters.                                                       | Resolved in P1: `module`, `importance` and read `status`.                             |
| C-03  | Low      | Concurrent creation with the same email answered 500 (unmapped `23505`).                                | Resolved in P1: mapped to the same `400` as the pre-check; tested concurrently.       |
| C-04  | Low      | `notifications.status` was unused.                                                                      | Resolved in P6: dropped.                                                              |
| D-01  | Low      | Refresh tokens of deleted users remained.                                                               | Resolved in D2.                                                                       |
| D-02  | Low      | `users.refresh_token*` columns were unused.                                                             | Resolved in P6: dropped.                                                              |
| D-03  | Medium   | The global throttler, interceptors and filter broke WebSocket messages.                                 | Resolved in D.                                                                        |
| D-04  | Low      | `bcryptjs` stayed until every bcrypt hash was replaced.                                                 | Resolved in P6 (owner decision; Supabase had no users): removed.                      |
| D-05  | Medium   | Log files were never trimmed.                                                                           | Resolved in F (stdout only).                                                          |
| D-06  | Low      | `ScheduleModule` had no jobs.                                                                           | Resolved in E3.                                                                       |
| E-01  | Low      | Cached lists could show notifications deleted by retention for up to 5 minutes.                         | Resolved in P1: retention bumps the cache version.                                    |
| E-02  | Medium   | Socket delivery from the outbox relay reached only sockets on the relay's instance.                     | Resolved in P5 (Redis adapter); tested with two instances and with Redis down.        |
| E-03  | Low      | No admin endpoint for outbox dead letters.                                                              | Resolved in P5: list, get and requeue, `super-admin` only.                            |
| E-04  | Low      | Push and welcome email are at least once.                                                               | Accepted.                                                                             |
| F-01  | Low      | Outbox consumer failures reach Observe as logs and metrics, not error events.                           | Resolved in P7: `outbox_failures_total`; error events are impossible outside a trace. |
| F-02  | Low      | Failed requests were logged twice.                                                                      | Resolved in P1.                                                                       |
| F-03  | Low      | An FCM spec failed once and passed on every rerun.                                                      | Resolved in P3: the Firebase client is injected, no module mock.                      |
| G-01  | Low      | `pg` deprecation warning from TypeORM's migration runner.                                               | Open (upstream: `pg` 9 and a TypeORM release).                                        |
| G-02  | Medium   | The cache never used Redis (`{ store }` ignored by `@nestjs/cache-manager` 12).                         | Resolved in G; regression e2e test.                                                   |
| G-03  | Medium   | Database TLS did not verify the certificate.                                                            | Resolved; checked live against the Supabase pooler.                                   |
| G-04  | Low      | Reset-code attempt counter was read, then written (race).                                               | Resolved in P1: atomic Lua increment; tested with concurrent guesses.                 |
| G-05  | Low      | A Redis that accepts connections but does not answer delayed cache calls by about 3 s.                  | Resolved in P1: 500 ms command timeout.                                               |
| G-06  | Low      | TypeScript held at 6.0 by `@nestjs/cli`.                                                                | Open (upstream).                                                                      |
| G-07  | Low      | npm 11 install-script approval warning for `protobufjs`.                                                | Informational.                                                                        |
| H-01  | Low      | Postman hard-coded record ids.                                                                          | Resolved in H.                                                                        |
| H-02  | Low      | Postman "Create User" lacked `companyId`.                                                               | Resolved in H.                                                                        |
| H-03  | Medium   | `trust proxy` 1: without exactly one proxy in front, spoofed `X-Forwarded-For` defeats the rate limits. | Resolved in P1: `TRUST_PROXY`, `true` refused; the deployment sets the right value.   |
| H-04  | Low      | Throttler counters were per instance.                                                                   | Resolved in P5: Redis storage, in-memory fallback.                                    |
| H-05  | Low      | `.env.example` suggested 5 requests per route per 15 minutes.                                           | Resolved in P1: 100 per minute.                                                       |
| P0-01 | Low      | Reset-code requests answered faster for unknown emails, revealing which accounts exist.                 | Resolved in P3: the email goes through the outbox.                                    |
| P1-01 | Low      | `npm audit`: `minimatch` advisory under `@nestjs/cli`.                                                  | Resolved in P1: patch-level override.                                                 |
| P6-01 | Medium   | Verifying a reset code could overwrite a code issued meanwhile (lost update).                           | Resolved in P6: conditional single statements on `password_reset_codes`.              |
| P6-02 | Low      | Missing foreign keys on notification and company references.                                            | Resolved in P6.                                                                       |
| P6-03 | Low      | Duplicate unique indexes beside unique constraints.                                                     | Resolved in P6: dropped.                                                              |
| P6-04 | Low      | Nothing kept a second `super-admin` from being created.                                                 | Resolved in P6: partial unique index.                                                 |
| P6-05 | Low      | Device tokens, notification targets and reset history were JSON lists.                                  | Resolved in P6: five tables, data migrated.                                           |
| P8-01 | Medium   | A one-line `FIREBASE_PRIVATE_KEY` (with `\n` escapes) reached Firebase unconverted, so push could fail. | Resolved in P8: converted in `fcmConfig`; unit-tested, not checked against Firebase.  |
| P8-02 | Low      | Configuration and 12 environment variables nothing read.                                                | Resolved in P8: removed; `.env` and `.env.example` hold the same keys.                |

## C. NestJS-first compliance

Versions: NestJS 12.6.3, Node.js 26.14, TypeScript 6.0.3, TypeORM 1.1.4. Each choice was checked against https://docs.nestjs.com/ and the installed packages' type definitions.

| Feature           | Implementation now                                                                                         | Official option                          | Adopted | Notes                                                                                                                  |
| ----------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------- |
| Authentication    | `@nestjs/authentication` 1.0.0: JWT bearer, rotating refresh tokens in a TypeORM store, `PasswordHasher`   | Same                                     | Yes     | Replaced Passport and `@nestjs/jwt`; the store passes the package's contract tests.                                    |
| Permissions       | `@nestjs/authorization` 1.0.0 policies, deny by default                                                    | Same                                     | Yes     | Replaced a custom `RolesGuard`.                                                                                        |
| Database          | `@nestjs/typeorm` 12 with migrations                                                                       | Same                                     | Yes     | Kept the project's ORM.                                                                                                |
| Events and queues | `@nestjs/outbox` 1.0.0 (PostgreSQL), schema in our migrations                                              | Outbox, BullMQ, event emitter            | Outbox  | BullMQ and the event emitter were not needed: the work is a commit-then-deliver flow.                                  |
| Scheduling        | `@nestjs/schedule` with `@nestjs/locks` 1.0.0 (`@OnOneInstance`, `@WithoutOverlapping`)                    | Same                                     | Yes     | The lock store is the project's own TypeORM store, checked with the package's store contract tests.                    |
| Caching           | `@nestjs/cache-manager` 12 + `@keyv/redis`                                                                 | Same                                     | Yes     | Health ping, counters and fail-closed reads use the Redis client directly, because cache-manager hides store errors.   |
| Real-time         | `@nestjs/websockets` + socket.io gateway, `@socket.io/redis-adapter` 8.3 in a custom `IoAdapter`           | Same (adapter page)                      | Yes     | The adapter's unhandled publish/subscribe promises are caught, so a Redis outage cannot end the process.               |
| Health checks     | `@nestjs/terminus` 12.2                                                                                    | Same                                     | Yes     |                                                                                                                        |
| Rate limiting     | `@nestjs/throttler` 6.8, HTTP only, with a Redis `ThrottlerStorage`                                        | Same                                     | Yes     | Custom storage: the package ships none, and the community Redis storage needs ioredis and supports Nest up to 11 only. |
| Configuration     | `@nestjs/config`; typed readers per area, some of which refuse invalid values at startup                   | Same, with `validationSchema`/`validate` | Partly  | No schema over the whole environment; `TRUST_PROXY`, mail, database TLS, the JWT key and the seed are checked.         |
| Observability     | `@nestjs/observe` 0.3.30; the existing winston logger writes JSON to stdout and forwards to Observe        | Same                                     | Yes     | Winston kept as the project's logger.                                                                                  |
| Email             | `@nestjs/mail` 1.0.0: `SmtpTransport`, `LogMailTransport` in development, `InMemoryMailTransport` in tests | Same                                     | Yes     | Replaced the Brevo HTTP client and axios (P3).                                                                         |
| i18n              | `@nestjs/i18n` 1.0.0, `Accept-Language` only, English and Arabic                                           | Same                                     | Yes     | Added in P4.                                                                                                           |
| HTTP integrations | None left (Firebase through `firebase-admin`)                                                              | `@nestjs/resilience`                     | No      | Not needed: the outbox retries deliveries.                                                                             |
| Validation        | class-validator `ValidationPipe`, whitelist and `forbidNonWhitelisted`                                     | Standard Schema or class-validator       | Yes     | Still supported; kept.                                                                                                 |
| Error handling    | Global `HttpExceptionFilter`, delegating socket errors to `BaseWsExceptionFilter`                          | Exception filters                        | Yes     |                                                                                                                        |
| Testing           | `@nestjs/testing`, Vitest 5, Supertest, socket.io-client                                                   | Same                                     | Yes     |                                                                                                                        |

## D. Implemented changes

**Volume.** 246 files changed against `main`: 131 added, 33 deleted, 82 modified. Commits by stage:

- **A** (6d4d8df, 23c79fc): restored the runtime dependencies, made the imports ESM, removed `@nestjs/mau`.
- **B and C** (475e163, e6f4e43): the security fixes listed in B, migrations, per-recipient read state, company lifecycle, the job-id lock and the response envelope.
- **D** (afd2a59 to 1ff7012): `@nestjs/authentication`, the refresh-token store, scrypt, `@nestjs/authorization` policies, and removal of the dead code and `@nestjs/jwt`.
- **E** (0e30ffd to 213ebf5): outbox delivery and welcome email, 90-day retention, outbox housekeeping, and a lock store.
- **F** (3f94304 to 503bd80): stdout logs, Observe options, no personal data in logs, crash exit, custom metrics.
- **G** (1ab1c6c to 1aaef92): Node 26, Vitest 5, `@nestjs/terminus` probes, the Redis cache fix, the Docker image, local compose, and database TLS verification.
- **H** (25160c5 to ab13146): rate-limit and shared-cache e2e tests, the Postman variables, README, backlog and the first version of this report.
- **P1** (3c2c690 to 31ffc52): unique-violation mapping, validation gaps, atomic reset attempts, Redis command timeout, `TRUST_PROXY`, single failure logging, notification filters.
- **P2** (a9d07e3, 405d612): self-registration removed; idempotent super-admin seed.
- **P3** (50ebb95 to 18ca5e2): `PushSender`, `@nestjs/mail`, reset codes through the outbox.
- **P4** (3c37329, 6fbf9ec): English and Arabic responses and reset emails.
- **P5** (522bb05 to c28eb7d): socket.io Redis adapter, Redis throttler storage, dead-letter endpoints.
- **P6** (fb41281, 9dde0a9): normalized tables, foreign keys, one super admin, role notifications within a company, no bcrypt.
- **P7** (f800648, 0e0a0e6): `outbox_failures_total`.
- **P8** (93d5fd7, bef802b): Firebase key fix, dead code and configuration removed, README architecture and setup.

**Dependencies added:** `@nestjs/authentication`, `@nestjs/authorization`, `@nestjs/outbox`, `@nestjs/locks`, `@nestjs/terminus`, `@nestjs/mail`, `@nestjs/i18n`, `@socket.io/redis-adapter`, `@redis/client`, plus the runtime packages the code already imported but `package.json` did not declare.

**Dependencies removed:** `@nestjs/mau`, axios, `bcryptjs` and `@types/bcryptjs`, `source-map-support`. Passport, `@nestjs/jwt` and `ms` were declared in Stage A for the existing code, then replaced in Stage D.

**Migrations:** `InitialSchema`, `NotificationReads`, `CompanySuspensionGate`, `RefreshTokens`, `OutboxSchema`, `LocksAndNotificationRetention`, `NormalizedTables`, `ForeignKeysAndUniqueIndexes`.

**Configuration:**

- Added: `DB_SSL`, `DB_SSL_CA`, `DB_MIGRATIONS_RUN`, the Observe keys, `TRUST_PROXY`, `MAIL_TRANSPORT`, `SMTP_URL`, `MAIL_FROM`, `MAIL_BRAND_NAME`, and `LOCAL_*` for compose.
- Removed: `LOG_PATH`, `BREVO_API_KEY`, `EMAIL_*`, two cache TTLs, three Socket.IO ping settings and seven unused `FIREBASE_*` fields.
- `JWT_SECRET` is required. `.env.example` lists every variable the app reads, and `.env` has the same keys.

**Contract changes, all approved by the owner:**

- `verify-reset-code` needs `email`; it answers `500` while Redis is down (fails closed).
- Every user signed in again once; refresh tokens rotate.
- Notification responses use the `{ status, data }` envelope, and read status is per recipient.
- A missing permission answers a generic `403`.
- `POST /auth/sign-up` is removed.
- A global sender of a role notification must send `companyId` (`400` without it, `404` for an unknown company).
- Send failures of the reset-code email are no longer reported to the request (it goes through the outbox).
- An account still holding a bcrypt hash must reset its password (Supabase had none).
- New: `module` and `importance` filters on `GET /notifications`, `/outbox/dead-letters` endpoints, `Accept-Language`.

## E. Isolation report

| Area                      | Status             | Evidence                                                                                                                                                                                                                                                    |
| ------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Database and repository   | Verified           | `isolation.e2e`: lists only the tenant's and user's own notifications under concurrent requests; a user cannot mark another user's notification. `authorization.e2e`: every route for 4 roles.                                                              |
| Account management        | Verified           | An admin cannot change the super admin or grant `admin`; deactivated users are blocked at once and their refresh tokens revoked; a second `super-admin` is refused by the database.                                                                         |
| Notifications             | Verified           | Per-recipient read state (`data-integrity.e2e`); role and user targets resolved within the notification's company, users outside it left out (`outbox.e2e`, `isolation.e2e`).                                                                               |
| Events and queues         | Verified           | Outbox payloads carry ids only; consumers reload records and recipients from the database; no message when the transaction rolls back (`outbox.e2e`); requeued dead letters keep their id (`dead-letters.e2e`).                                             |
| Email and OTP             | Verified           | One account's code cannot verify another; unknown emails get the same answer and no email (`isolation.e2e`); the code is never written to the outbox or logs.                                                                                               |
| Push tokens               | Verified           | A device token belongs to one account (primary key) and moves to the user who signs in; removal touches only that user's tokens.                                                                                                                            |
| Cache                     | Verified           | Keys scoped by user, role and company with version counters; two instances on one Redis see each other's invalidations (`shared-cache.e2e`).                                                                                                                |
| Real-time                 | Verified           | Sockets need an access token; rooms come from the authenticated user; messages are refused once access ends (`isolation.e2e`); delivery and forced disconnects reach a second instance (`multi-instance.e2e`).                                              |
| Request and async context | Partially verified | The user is loaded per request by `@nestjs/authentication` (`AsyncLocalStorage`). The concurrent list test passes; there is no dedicated test for context leaks between concurrent requests.                                                                |
| Concurrency               | Verified           | Job ids, duplicate emails and duplicate company fields are tested with concurrent requests (`data-integrity.e2e`), reset attempts with concurrent Redis increments; reset-code consumption by unit tests that interleave a new code between read and write. |

## F. Event-driven architecture report

| Workflow                          | Classification                               | Mechanism                                                                                                                              |
| --------------------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Notification delivery             | Must follow the commit and survive a restart | `notification.created` outbox message written in the same transaction; consumers `notification-socket` and `notification-push`.        |
| Welcome email                     | Same                                         | `user.created` message; consumer `welcome-email`.                                                                                      |
| Reset-code email                  | Same, and answers in constant time           | `password.reset-code-requested` message (no code); consumer `reset-code-email` generates the code, stores its hash and sends it.       |
| Retention and outbox housekeeping | Scheduled, one instance                      | `@Cron` 03:00 UTC with `@OnOneInstance` and `@WithoutOverlapping`; notifications after 90 days, inbox after 30, dead letters after 14. |

**Retries and failures.**

- The relay retries failed consumers up to 20 times and moves messages that keep failing to dead letters; an email the server refuses for good goes there at once.
- A `super-admin` can list and requeue dead letters.
- The consumer inbox prevents a message from being processed twice, except for push and email, which are at least once (E-04).
- A failed push is logged and not retried, so devices that already received it are not notified twice.

**Worker isolation.** Consumers receive ids only and re-check ownership against the database.

**Observability.** Delivery, email, retention and outbox metrics are recorded, and `outbox_failures_total{topic,outcome}` counts retries and dead letters (F-01).

## G. Observability report

- **Package:** `@nestjs/observe` 0.3.30, consulted at docs.nestjs.com (Observe) and checked against its type definitions. `ObserveModule.forRootAsync` is the first import, with options in `src/config/observe.config.ts`.
- **When it records:** only when both keys are set and `NODE_ENV` is not `test`.
- **What it records:**
  - All HTTP routes, except `/health` and `/ready`.
  - WebSocket messages and scheduled jobs, tagged with `environment`.
  - No spans for `400`, `401`, `403` and `404` responses.
  - The user id, taken from the authenticated user.
- **Logs:** JSON on stdout under `NODE_ENV=production`, forwarded to Observe. They carry ids only: no emails, IP addresses, user agents, query strings, tokens or OTPs.
- **Metrics:** notification delivery, email results, retention runs, outbox failures, and outbox gauges (sampled every 60 s), with fixed labels only.
- **Outbox consumers:** the relay is not a traced operation, so consumer errors cannot become error events; they show as the relay's warning log and in `outbox_failures_total`. Alert on `outcome="dead_lettered"`.
- **Verified:** locally, against a pass-through proxy (status and size only) in Stage F: requests, logs and metrics were sent and accepted. The new counter is unit-tested.
- **Not verified by me:** the dashboard contents, including `outbox_failures_total`; the owner reviews the dashboard.

## H. Database and performance report

- **Migrations:** 8. The first 6 are applied to Supabase. `NormalizedTables` and `ForeignKeysAndUniqueIndexes` run on the local e2e database and on a fresh database in the Docker stack (P9); on Supabase they wait for the owner's approval after this report. `normalization-migration.e2e` checks the data move, the refusal while two super admins exist, the foreign keys, and `down` followed by `up`.
- **Integrity:** foreign keys on every reference between users, companies and notifications (sender and author set to null when their user is deleted); tokens, targets and reset data are deleted with their user; one unique constraint per unique column; one `super-admin`.
- **Indexes and limits:** indexes on `notifications.created_at` for retention (batched deletes) and on every new foreign key. List queries are capped at 100 rows.
- **Transactions:**
  - Company delete.
  - Notification, its targets and its outbox message.
  - User and outbox message.
  - Reset-code request (user row locked) and password reset (verified code consumed in the same transaction).
  - Job-id allocation, with a row lock.
- **Cache:** notification lists (5 min) and unread counts (1 min) in Redis, with versioned invalidation. While Redis is down, cached requests are about 1 s slower and served from the database.
- **N+1:** recipients are resolved with one query per delivery, and push sends go out in batches of 500. No N+1 was found on the request paths reviewed; there was no load test.

## I. Security report

- **Authentication:**
  - Short-lived JWT access tokens and opaque rotating refresh tokens. A reused refresh token revokes its family.
  - scrypt passwords; bcrypt is gone.
  - The user is loaded on every request, so deactivation, company suspension and password changes take effect at once.
  - Log-out revokes all of the user's refresh tokens, removes their device tokens and closes their sockets.
  - No self-registration; the super admin is created by an idempotent seed.
- **Authorization:** deny by default with `@nestjs/authorization` policies. `authorization.e2e` fails on any route that declares no permission or is missing from its matrix.
- **OWASP-related fixes:** injection (B-04), broken access control (B-02, B-07, C-01), authentication failures (B-03, B-05, B-09), security misconfiguration (B-08, G-03, H-03), sensitive-data exposure in logs (B-13), account enumeration (P0-01). Mass assignment stays blocked by the whitelisted DTOs (`forbidNonWhitelisted`).
- **Rate limits:** shared by every instance in Redis, per instance while Redis is down; the client address follows `TRUST_PROXY`.
- **Secrets:**
  - `.env` is excluded from git and from the Docker image.
  - `JWT_SECRET` is required.
  - The Observe keys were written by the owner's `link` command, not by the audit.
- **Remaining risks:** a `TRUST_PROXY` that does not match the deployment (H-03). No external scanner or penetration test was run.

## J. Dependency report

- **Upgraded:** Vitest 4 to 5, `@types/node` 24 to 26; the engine requirement is Node.js 26 or later.
- **Held:**
  - TypeScript 6.0 (G-06).
  - `pg` 8 (9 is not released, G-01).
- **Overrides:** `ws` ^8.23.1 under `engine.io-client`; `minimatch` 11.0.10 under `@nestjs/cli` (P1-01; remove once the CLI ships the fix).
- **Audit:** `npm audit` on the final tree reports 0 vulnerabilities (npm advisory database; direct and transitive dependencies). This does not prove the dependencies free of vulnerabilities.
- **Warning:** npm 11's install-script approval for `protobufjs` (G-07).

## K. Infrastructure report

- **Docker image:**
  - Multi-stage `node:26-alpine` build.
  - Production dependencies only, root-owned code, runs as the `node` user (uid 1000), no `.env`.
  - `HEALTHCHECK` on `/health`.
  - `GIT_SHA` passed in as the Observe release.
- **compose.yaml:** local only. PostgreSQL 17, Redis 7, a one-shot migration, and the app on `127.0.0.1:8000`, with `MAIL_TRANSPORT=log` and no Firebase or Observe keys. Compose reads `.env` only to fill in `${...}` variables (`LOCAL_*`); no value from it reaches the containers.
- **Probes:**
  - `/health`: liveness.
  - `/ready`: the database within 1 s; Redis degraded but still 200.
  - On `SIGTERM`, both answer 503 for 3 s, then the app closes; measured exit 0 in 3.8 s (Stage G).
  - Keep-alive is 65 s.
- **Releases:** migrations run as a release step (`npm run migration:run:prod`), or at startup with `DB_MIGRATIONS_RUN=true` for a single instance. Then `npm run seed:prod`, which does nothing once a `super-admin` exists.
- **Production needs:**
  - `NODE_ENV=production` (also turns on JSON logs, database TLS and the SMTP requirement).
  - `DB_SSL_CA`, `SMTP_URL`, `MAIL_FROM`.
  - `TRUST_PROXY` matching the proxies in front.
  - Redis.

## L. Test results

Run on the final tree on 2026-12-05 (P9), with local Docker PostgreSQL 17 and Redis 7 for the e2e tests and the Docker stack.

| Check                            | Result                                                                                                                                                                                                                                         |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build (`nest build`)             | Passed                                                                                                                                                                                                                                         |
| Type check (`tsc --noEmit`)      | Passed; also with `--noUnusedLocals --noUnusedParameters`                                                                                                                                                                                      |
| Lint (oxlint)                    | Passed with 3 warnings, all from before the audit (`no-misused-spread`); none added                                                                                                                                                            |
| Formatting (Prettier)            | Passed for `src`, `test`, README and docs                                                                                                                                                                                                      |
| Unit (Vitest)                    | Passed: 115 tests in 25 files; statement coverage 50.4% (unit tests only)                                                                                                                                                                      |
| E2E, isolation, queue and events | Passed: 234 tests in 17 files (authorization matrix, isolation, data integrity, outbox, dead letters, retention, lock store, refresh-token store, health, rate limits, Redis cache, shared cache, multi-instance, i18n, seed, migrations, app) |
| Docker                           | Passed in P9: image build; fresh stack ran all 8 migrations; app healthy as uid 1000; `/health` and `/ready` 200; seed created the super admin, then left it unchanged; sign-in and protected routes answered 200                              |
| Security                         | Covered by the isolation, authorization and rate-limit e2e tests; no external scanner or penetration test was run                                                                                                                              |
| Observability                    | Verified locally at the transport level in Stage F; dashboard not verified here                                                                                                                                                                |
| Dependency audit (`npm audit`)   | Passed: 0 vulnerabilities                                                                                                                                                                                                                      |
| Load or performance tests        | Not run: no tooling or target in the project                                                                                                                                                                                                   |

## M. Remaining work

**Before production:**

1. Apply the P6 migrations to Supabase (after the owner's review of this report), then the release steps on the production database.
2. Set `NODE_ENV=production`, `DB_SSL_CA` (Supabase: Project Settings > Database > SSL Configuration), `SMTP_URL` and `MAIL_FROM`.
3. Set `TRUST_PROXY` to match the proxies in front of the app (H-03).
4. Set production Observe keys on the server, and check `outbox_failures_total` in the dashboard.

**Upstream:** TypeScript 7 support in the Nest CLI (G-06), `pg` 9 with TypeORM (G-01), and removing the `minimatch` override once `@nestjs/cli` ships the fix.

**Accepted:** push and email are delivered at least once (E-04).

**Opportunity:** a validation schema over the whole environment in `ConfigModule` (today only some values are checked at startup).

**Unverified:**

- The Observe dashboard contents.
- Behaviour under real production load.
- Push delivery through Firebase with the P8 key fix (tests never reach Firebase).
- Context isolation between concurrent requests has no dedicated test (covered indirectly by the concurrent isolation tests).
