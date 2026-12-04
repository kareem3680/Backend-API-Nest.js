# Production Audit Report

Audit of the multi-tenant NestJS API, run in stages A to H on branch `audit/stages-a-b` (31 commits, not pushed or merged). Each stage was reviewed and approved before the next one started. Open items and their history are in [AUDIT_BACKLOG.md](AUDIT_BACKLOG.md).

## A. Executive summary

**Condition before the audit.** The project did not build: runtime dependencies were missing from `package.json` and the imports were not valid ESM. Once it built, Stage B found:

- 4 critical issues: admin scope, privilege escalation through a role update, password-reset account takeover, and SQL injection through `sort`.
- 6 high issues, among them token confusion, shared notification read state, unauthenticated WebSocket CORS, a JWT secret fallback, and a schema built with `synchronize`.
- Several medium issues, among them a cache that never worked and personal data in logs.

**Condition now.**

- Every critical and high finding is resolved.
- Authentication and permissions run on the first-party `@nestjs/authentication` and `@nestjs/authorization` packages.
- The schema is managed by 6 TypeORM migrations, applied to the Supabase test database.
- Notification delivery and the welcome email go through a transactional outbox (`@nestjs/outbox`).
- Scheduled jobs run on one instance (`@nestjs/locks`).
- Logs go to stdout without personal data, and telemetry goes to NestJS Observe.
- Liveness and readiness probes exist, the cache really uses Redis, the Docker image runs as non-root, and the database certificate is verified.

**Architecture.** The modular structure was kept: `src/common`, `src/config`, `src/database`, `src/shared` and `src/modules/{identity,notifications}`. Tenancy is by company:

- `companyId` comes from the user record, which is loaded on every request.
- `super-admin` and `admin` are global roles. This was confirmed by the owner, who chose to keep admins global.

**Production readiness.** Ready for a single instance behind one reverse proxy, after the three steps below. Running several instances needs two more fixes: the socket.io Redis adapter (B-17/E-02) and shared throttler storage (H-04).

1. Set `DB_SSL_CA` to Supabase's CA certificate.
2. Set `NODE_ENV=production` on the server.
3. Choose real rate limits in place of the `.env.example` values (H-05).

**Remaining risks.**

- The deployment must sit behind exactly one proxy, or clients can bypass the rate limits (H-03).
- Development can send real email (rest of B-14).
- Role notifications sent by global roles reach nobody (C-01, needs a product decision).

## B. Audit findings

Severity at discovery. "Resolved" means fixed and covered by tests unless noted otherwise.

### Stage B (initial security and integrity review)

| ID   | Severity | Module                     | Finding and root cause                                                                                           | Resolution                                                                                                                                       |
| ---- | -------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| B-01 | Critical | identity                   | Admins were not scoped to a tenant while the README said they were.                                              | Owner decision: admins stay global; the README and the permissions were made consistent (only `super-admin` manages admins).                     |
| B-02 | Critical | identity / admin-dashboard | Privilege escalation: an admin could change roles, including granting `admin` or editing the super admin.        | `UserManagementPolicy`: only `super-admin` grants `admin` or manages admin accounts; nobody manages their own account (475e163, ef277d7).        |
| B-03 | Critical | identity / password        | Password-reset takeover: the code was verified without the email, so any valid code could reset another account. | Verify takes `{ email, resetCode }`; 5 wrong attempts void the code; cooldown and hourly cap; `randomInt` codes; same answer for unknown emails. |
| B-04 | Critical | common / ApiFeatures       | SQL injection through `sort` (and crafted filter keys) built into the query.                                     | Sort, select and filter are allowlisted from entity metadata; secret columns are refused; `limit` is capped at 100.                              |
| B-05 | High     | identity / auth            | Token confusion: refresh tokens were accepted as bearer tokens.                                                  | Typed tokens, then `@nestjs/authentication` (JWT access, opaque rotating refresh tokens with theft detection).                                   |
| B-06 | High     | notifications / FCM        | A device push token stayed with the previous user after another user signed in on that device.                   | The token moves to the user who signs in.                                                                                                        |
| B-07 | High     | notifications              | Read state was shared: one recipient reading a role notification marked it read for everyone.                    | Per-recipient `notification_reads` table, backfilled by migration.                                                                               |
| B-08 | High     | socket                     | WebSocket CORS `*` and weak handshake checks.                                                                    | `ALLOWED_ORIGINS`, access token only, session re-checked per message, sockets closed on log-out, deactivation and password change.               |
| B-09 | High     | config                     | `JWT_SECRET` had a hard-coded fallback.                                                                          | Required; `@nestjs/authentication` refuses keys under 32 bytes.                                                                                  |
| B-10 | High     | database                   | Schema built by `synchronize`, which can drop columns.                                                           | `synchronize: false`; 6 migrations; the initial one adopts an existing schema.                                                                   |
| B-11 | Medium   | notifications / cache      | Cache invalidation never matched the stored keys.                                                                | Versioned keys per user and company (C); the cache itself was not Redis until G-02.                                                              |
| B-12 | Medium   | identity                   | Weak rate limits and account enumeration on reset.                                                               | Log-in 10/min, reset routes 5/min, enumeration-safe answers.                                                                                     |
| B-13 | Medium   | logging                    | Emails, IPs, user agents and query strings in logs.                                                              | Removed in F2; logs carry ids only.                                                                                                              |
| B-14 | Medium   | FCM / email                | Tokens dropped on any FCM error; no email timeout; development can send real email.                              | Partly: invalid tokens only, one atomic `UPDATE`, 10 s email timeout. Open: development sends real email; an empty `BREVO_API_KEY` still sends.  |
| B-15 | Medium   | companies                  | Suspension rewrote `users.active`; delete was not atomic.                                                        | Suspension enforced through `companies.active` at every check; delete in one transaction.                                                        |
| B-16 | Medium   | users                      | Job ids could collide under concurrent creation.                                                                 | Allocation serialized per company with a row lock (tested concurrently).                                                                         |
| B-17 | Medium   | process / socket           | `process.exit` on `unhandledRejection`; no socket.io Redis adapter.                                              | Partly: a crash now closes the app (at most 5 s) and exits 1. Open: Redis adapter.                                                               |
| B-18 | Medium   | common                     | Dead modules, guards, DTOs and `@nestjs/jwt`.                                                                    | Removed in D5 (27 files deleted over the audit).                                                                                                 |
| B-L1 | Low      | companies                  | No `ParseUUIDPipe` on `GET /companies/:companyId/users`: `not-a-uuid` answers 500.                               | Open.                                                                                                                                            |
| B-L2 | Low      | profile                    | `name` allows 32 characters, the column 30.                                                                      | Open.                                                                                                                                            |
| B-L3 | Low      | notifications              | `toRole` values not validated against the roles.                                                                 | Open.                                                                                                                                            |
| B-L4 | Low      | identity                   | bcrypt cost 8.                                                                                                   | scrypt (`PasswordHasher`); bcrypt hashes are replaced at the next sign-in (D3).                                                                  |

### Found in later stages

| ID   | Severity | Finding                                                                                                 | Status                                              |
| ---- | -------- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| C-01 | Medium   | Role notifications sent by global roles reach nobody (`companyId` is null).                             | Open: product decision.                             |
| C-02 | Low      | `GET /notifications` refuses the generic filters.                                                       | Open.                                               |
| C-03 | Low      | Concurrent creation with the same email answers 500 (unmapped `23505`).                                 | Open.                                               |
| C-04 | Low      | `notifications.status` is unused.                                                                       | Open: drop in a later migration.                    |
| D-01 | Low      | Refresh tokens of deleted users remained.                                                               | Resolved in D2.                                     |
| D-02 | Low      | `users.refresh_token*` columns unused.                                                                  | Open: drop in a later migration.                    |
| D-03 | Medium   | The global throttler, interceptors and filter broke WebSocket messages.                                 | Resolved.                                           |
| D-04 | Low      | `bcryptjs` stays until every bcrypt hash is replaced.                                                   | Open by design.                                     |
| D-05 | Medium   | Log files were never trimmed.                                                                           | Resolved in F (stdout only).                        |
| D-06 | Low      | `ScheduleModule` had no jobs.                                                                           | Resolved in E3.                                     |
| E-01 | Low      | Cached lists can show notifications deleted by retention for up to 5 minutes.                           | Accepted.                                           |
| E-02 | Medium   | Socket delivery from the outbox relay reaches only sockets on the relay's instance.                     | Open (same fix as B-17).                            |
| E-03 | Low      | No admin endpoint for outbox dead letters.                                                              | Open.                                               |
| E-04 | Low      | Push and welcome email are at least once.                                                               | Accepted.                                           |
| F-01 | Low      | Outbox consumer and job failures reach Observe as logs and metrics, not error events.                   | Open.                                               |
| F-02 | Low      | Failed requests are logged twice.                                                                       | Open.                                               |
| F-03 | Low      | `fcm.service.spec.ts` failed once and passed on every rerun.                                            | Watch.                                              |
| G-01 | Low      | `pg` deprecation warning from TypeORM's migration runner.                                               | Open (upstream).                                    |
| G-02 | Medium   | The cache never used Redis (`{ store }` ignored by `@nestjs/cache-manager` 12).                         | Resolved in G; regression e2e test added in H.      |
| G-03 | Medium   | Database TLS did not verify the certificate.                                                            | Resolved; checked live against the Supabase pooler. |
| G-04 | Low      | Reset-code attempt counter is read, then written (race).                                                | Open.                                               |
| G-05 | Low      | Redis that accepts connections but does not answer delays cache calls by about 3 s.                     | Open.                                               |
| G-06 | Low      | TypeScript held at 6.0 by `@nestjs/cli`.                                                                | Open (upstream).                                    |
| G-07 | Low      | npm 11 install-script approval warning for `protobufjs`.                                                | Informational.                                      |
| H-01 | Low      | Postman hard-coded record ids.                                                                          | Resolved in H.                                      |
| H-02 | Low      | Postman "Create User" lacked `companyId`.                                                               | Resolved in H.                                      |
| H-03 | Medium   | `trust proxy` 1: without exactly one proxy in front, spoofed `X-Forwarded-For` defeats the rate limits. | Open: deployment requirement, documented.           |
| H-04 | Low      | Throttler counters are per instance.                                                                    | Open.                                               |
| H-05 | Low      | `.env.example` suggests 5 requests per route per 15 minutes.                                            | Open: choose the production value.                  |

## C. NestJS-first compliance

Versions: NestJS 12.6.3, Node.js 26.14, TypeScript 6.0.3, TypeORM 1.1.4. Each choice was checked against https://docs.nestjs.com/ and the installed packages' type definitions.

| Feature           | Implementation now                                                                                       | Official option                          | Adopted | Notes                                                                                                                                      |
| ----------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Authentication    | `@nestjs/authentication` 1.0.0: JWT bearer, rotating refresh tokens in a TypeORM store, `PasswordHasher` | Same                                     | Yes     | Replaced Passport and `@nestjs/jwt`; the store passes the package's contract tests.                                                        |
| Permissions       | `@nestjs/authorization` 1.0.0 policies, deny by default                                                  | Same                                     | Yes     | Replaced a custom `RolesGuard`.                                                                                                            |
| Database          | `@nestjs/typeorm` 12 with migrations                                                                     | Same                                     | Yes     | Kept the project's ORM.                                                                                                                    |
| Events and queues | `@nestjs/outbox` 1.0.0 (PostgreSQL), schema in our migrations                                            | Outbox, BullMQ, event emitter            | Outbox  | BullMQ and the event emitter were not needed: the work is a commit-then-deliver flow.                                                      |
| Scheduling        | `@nestjs/schedule` with `@nestjs/locks` (`@OnOneInstance`, `@WithoutOverlapping`)                        | Same                                     | Yes     | The lock store is the project's own TypeORM store, checked with the package's store contract tests.                                        |
| Caching           | `@nestjs/cache-manager` 12 + `@keyv/redis`                                                               | Same                                     | Yes     | Fixed in G to really use Redis; health ping and fail-closed reads use the Redis client directly, because cache-manager hides store errors. |
| Real-time         | `@nestjs/websockets` + socket.io gateway                                                                 | Same                                     | Yes     | No Redis adapter yet (B-17).                                                                                                               |
| Health checks     | `@nestjs/terminus` 12.2                                                                                  | Same                                     | Yes     | Added in G.                                                                                                                                |
| Rate limiting     | `@nestjs/throttler` 6.8 with a subclass that skips WebSocket traffic                                     | Same                                     | Yes     | In-memory storage (H-04).                                                                                                                  |
| Configuration     | `@nestjs/config` without a validation schema                                                             | Same, with `validationSchema`/`validate` | Partly  | Opportunity: validate the environment at startup.                                                                                          |
| Observability     | `@nestjs/observe` 0.3.30; the existing winston logger writes JSON to stdout and forwards to Observe      | Same                                     | Yes     | Winston kept as the project's logger.                                                                                                      |
| Email             | Existing Brevo HTTP client (axios) with a 10 s timeout                                                   | `@nestjs/mail`                           | No      | The working Brevo integration was kept; moving to `@nestjs/mail` was not evaluated in this audit.                                          |
| HTTP integrations | axios called directly (Brevo)                                                                            | `@nestjs/resilience` for retries         | No      | The outbox retries delivery; a request-level retry policy was not added.                                                                   |
| Validation        | class-validator `ValidationPipe`, whitelist and `forbidNonWhitelisted`                                   | Standard Schema or class-validator       | Yes     | Still supported; kept.                                                                                                                     |
| Error handling    | Global `HttpExceptionFilter`, delegating socket errors to `BaseWsExceptionFilter`                        | Exception filters                        | Yes     |                                                                                                                                            |
| Testing           | `@nestjs/testing`, Vitest 5, Supertest, socket.io-client                                                 | Same                                     | Yes     |                                                                                                                                            |

## D. Implemented changes

**Volume.** 176 files changed: 71 added, 27 deleted, 78 modified. Commits by stage:

- **A** (6d4d8df, 23c79fc): restored the runtime dependencies, made the imports ESM, removed `@nestjs/mau`.
- **B and C** (475e163, e6f4e43): the security fixes listed in B, migrations, per-recipient read state, company lifecycle, the job-id lock and the response envelope.
- **D** (afd2a59 to 1ff7012): `@nestjs/authentication`, the refresh-token store, scrypt, `@nestjs/authorization` policies, and removal of the dead code and `@nestjs/jwt`.
- **E** (0e30ffd to 213ebf5): outbox delivery and welcome email, 90-day retention, outbox housekeeping, and a lock store.
- **F** (3f94304 to 503bd80): stdout logs, Observe options, no personal data in logs, crash exit, custom metrics.
- **G** (1ab1c6c to 1aaef92): Node 26, Vitest 5, `@nestjs/terminus` probes, the Redis cache fix, the Docker image, local compose, and database TLS verification.
- **H** (25160c5, d6a203d, d035e05 and the docs commit): rate-limit and shared-cache e2e tests, the Postman variables, README, backlog and this report.

**Dependencies added:** `@nestjs/authentication`, `@nestjs/authorization`, `@nestjs/outbox`, `@nestjs/locks`, `@nestjs/terminus`, plus the runtime packages the code already imported but `package.json` did not declare.

**Dependencies removed:** `@nestjs/mau`. Passport, `@nestjs/jwt` and `ms` were declared in Stage A for the existing code, then replaced in Stage D.

**Migrations:** `InitialSchema`, `NotificationReads`, `CompanySuspensionGate`, `RefreshTokens`, `OutboxSchema`, `LocksAndNotificationRetention`.

**Configuration:**

- Added: `DB_SSL`, `DB_SSL_CA`, `DB_MIGRATIONS_RUN`, the Observe keys, and `LOCAL_*` for compose.
- Removed: `LOG_PATH`.
- `JWT_SECRET` is now required.

**Contract changes, all approved by the owner:**

- `verify-reset-code` needs `email`.
- Every user signed in again once.
- Refresh tokens rotate.
- Notification responses use the `{ status, data }` envelope, and read status is per recipient.
- A missing permission answers a generic `403`.
- `verify-reset-code` answers `500` while Redis is down (fails closed).

## E. Isolation report

| Area                      | Status             | Evidence                                                                                                                                                                                             |
| ------------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Database and repository   | Verified           | `isolation.e2e`: lists only the tenant's and user's own notifications under concurrent requests; a user cannot mark another user's notification. `authorization.e2e`: every route for 4 roles.       |
| Account management        | Verified           | An admin cannot change the super admin or grant `admin`; deactivated users are blocked at once and their refresh tokens revoked.                                                                     |
| Notifications             | Verified           | Per-recipient read state (`data-integrity.e2e`); recipients resolved within the notification's company (`outbox.e2e`).                                                                               |
| Events and queues         | Verified           | Outbox payloads carry ids only; consumers reload records and recipients from the database; no message when the transaction rolls back (`outbox.e2e`).                                                |
| Email and OTP             | Verified           | One account's code cannot verify another; unknown emails get the same answer and no email (`isolation.e2e`); the OTP is never written to the outbox.                                                 |
| Push tokens               | Verified           | A device token moves to the user who signs in; removal touches only that user's tokens.                                                                                                              |
| Cache                     | Verified           | Keys scoped by user, role and company with version counters; two instances on one Redis see each other's invalidations (`shared-cache.e2e`).                                                         |
| Real-time                 | Partially verified | Sockets need an access token; rooms come from the authenticated user (role rooms per company); messages are refused once access ends (`isolation.e2e`). Across instances: not delivered (B-17/E-02). |
| Request and async context | Partially verified | The user is loaded per request by `@nestjs/authentication` (`AsyncLocalStorage`). The concurrent list test passes; there is no dedicated test for context leaks between concurrent requests.         |
| Concurrency               | Partially verified | Job ids are tested under concurrent requests. Open: reset-attempt counter race (G-04), duplicate email under concurrency answers 500 (C-03).                                                         |

## F. Event-driven architecture report

| Workflow                          | Classification                               | Mechanism                                                                                                                              |
| --------------------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Notification delivery             | Must follow the commit and survive a restart | `notification.created` outbox message written in the same transaction; consumers `notification-socket` and `notification-push`.        |
| Welcome email                     | Same                                         | `user.created` message; consumer `welcome-email`.                                                                                      |
| Reset-code email                  | Synchronous, so the OTP is never stored      | Sent during the request.                                                                                                               |
| Retention and outbox housekeeping | Scheduled, one instance                      | `@Cron` 03:00 UTC with `@OnOneInstance` and `@WithoutOverlapping`; notifications after 90 days, inbox after 30, dead letters after 14. |

**Retries and failures.**

- The relay retries failed consumers and moves messages that keep failing to dead letters.
- The consumer inbox prevents a message from being processed twice, except for push and email, which are at least once (E-04).
- A failed push is logged and not retried, so devices that already received it are not notified twice.

**Worker isolation.** Consumers receive ids only and re-check ownership against the database.

**Observability.** Delivery, email, retention and outbox metrics are recorded. Consumer failures reach Observe as logs and metrics, not as error events (F-01).

## G. Observability report

- **Package:** `@nestjs/observe` 0.3.30, consulted at docs.nestjs.com (Observe) and checked against its type definitions. `ObserveModule.forRootAsync` is the first import, with options in `src/config/observe.config.ts`.
- **When it records:** only when both keys are set and `NODE_ENV` is not `test`.
- **What it records:**
  - All HTTP routes, except `/health` and `/ready`.
  - WebSocket messages and jobs, tagged with `environment`.
  - No spans for `400`, `401`, `403` and `404` responses.
  - The user id, taken from the authenticated user.
- **Logs:** JSON on stdout under `NODE_ENV=production`, forwarded to Observe. They carry ids only: no emails, IP addresses, user agents, query strings, tokens or OTPs.
- **Metrics:** notification delivery, email results, retention runs and outbox gauges (sampled every 60 s), with fixed labels only.
- **Verified:** locally, against a pass-through proxy (status and size only): requests, logs and metrics were sent and accepted.
- **Not verified by me:** the dashboard contents, because the Observe dashboard and MCP were not reachable from this session. The owner reviews the dashboard.
- **Limitations:** F-01 (consumer failures are not error events) and F-02 (failed requests are logged twice).

## H. Database and performance report

- **Migrations:** 6, applied to Supabase with approval. A fresh database runs all 6 (checked in the Docker stack).
- **Indexes and limits:** an index on `notifications.created_at` for retention, which deletes in batches. List queries are capped at 100 rows.
- **Transactions:**
  - Company delete.
  - Notification and outbox message.
  - User and outbox message.
  - Job-id allocation, with a row lock.
- **Cache:** notification lists (5 min) and unread counts (1 min) in Redis, with versioned invalidation. While Redis is down, cached requests are about 1 s slower and served from the database.
- **N+1:** recipients are resolved with one query per delivery, and push sends go out in batches of 500. No N+1 was found on the request paths reviewed; there was no load test.

## I. Security report

- **Authentication:**
  - Short-lived JWT access tokens and opaque rotating refresh tokens. A reused refresh token revokes its family.
  - scrypt passwords.
  - The user is loaded on every request, so deactivation, company suspension and password changes take effect at once.
  - Log-out revokes all of the user's refresh tokens and closes their sockets.
- **Authorization:** deny by default with `@nestjs/authorization` policies. `authorization.e2e` fails on any route that declares no permission or is missing from its matrix.
- **OWASP-related fixes:** injection (B-04), broken access control (B-02, B-07), authentication failures (B-03, B-05, B-09), security misconfiguration (B-08, G-03), sensitive-data exposure in logs (B-13). Mass assignment stays blocked by the existing whitelisted DTOs (`forbidNonWhitelisted`).
- **Secrets:**
  - `.env` is excluded from git and from the Docker image.
  - `JWT_SECRET` is required.
  - The Observe keys were written by the owner's `link` command, not by the audit.
- **Remaining risks:**
  - H-03: proxy requirement for the rate limits.
  - B-14: development can send real email.
  - G-04: reset-attempt race.
  - B-L1, B-L3: input validation gaps.

## J. Dependency report

- **Upgraded:** Vitest 4 to 5, `@types/node` 24 to 26; the engine requirement is now Node.js 26 or later.
- **Held:**
  - TypeScript 6.0 (G-06).
  - `pg` 8 (9 is not released, G-01).
  - An `overrides` entry pins `ws` 8.23 under `engine.io-client`.
- **Audit:** `npm audit` on the final tree reports 0 vulnerabilities (npm advisory database; direct and transitive dependencies).
- **Warning:** npm 11's install-script approval for `protobufjs` (G-07).

## K. Infrastructure report

- **Docker image:**
  - Multi-stage `node:26-alpine` build.
  - Production dependencies only, root-owned code, runs as the `node` user (uid 1000), no `.env`.
  - `HEALTHCHECK` on `/health`.
  - `GIT_SHA` passed in as the Observe release.
- **compose.yaml:** local only. PostgreSQL 17, Redis 7, a one-shot migration, and the app on `127.0.0.1:8000`. It never reads the app's secrets.
- **Probes:**
  - `/health`: liveness.
  - `/ready`: the database within 1 s; Redis degraded but still 200.
  - On `SIGTERM`, both answer 503 for 3 s, then the app closes; measured exit 0 in 3.8 s.
  - Keep-alive is 65 s.
- **Releases:** migrations run as a release step (`npm run migration:run:prod`), or at startup with `DB_MIGRATIONS_RUN=true` for a single instance.
- **Production needs:**
  - `NODE_ENV=production` (also turns on JSON logs and database TLS).
  - `DB_SSL_CA`.
  - One reverse proxy in front.
  - Redis.

## L. Test results

Run on the final tree on 2026-12-04, with local Docker PostgreSQL 17 and Redis 7 for the e2e tests.

| Check                            | Result                                                                                                                                                                 |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build (`nest build`)             | Passed                                                                                                                                                                 |
| Type check (`tsc --noEmit`)      | Passed                                                                                                                                                                 |
| Lint (oxlint)                    | Passed with 5 warnings, all from before the audit (`no-misused-spread` and similar); none added                                                                        |
| Formatting (Prettier)            | Passed for `src`, `test`, README and docs                                                                                                                              |
| Unit (Vitest)                    | Passed: 83 tests in 16 files; statement coverage 51.6% (unit tests only)                                                                                               |
| E2E, isolation, queue and events | Passed: 188 tests in 11 files (authorization matrix, isolation, data integrity, outbox, retention, lock store, refresh-token store, health, rate limits, shared cache) |
| Security                         | Covered by the isolation, authorization and rate-limit e2e tests; no external scanner or penetration test was run                                                      |
| Observability                    | Verified locally at the transport level in Stage F; dashboard not verified here                                                                                        |
| Dependency audit (`npm audit`)   | Passed: 0 vulnerabilities                                                                                                                                              |
| Docker                           | Verified in Stage G: build, non-root user, probes, Redis down, database down, `SIGTERM`; not rerun in H (no Docker files changed)                                      |
| Load or performance tests        | Not run: no tooling or target in the project                                                                                                                           |

## M. Remaining work

**Before production:**

1. Set `DB_SSL_CA` (Supabase: Project Settings > Database > SSL Configuration) and `NODE_ENV=production`.
2. Deploy behind exactly one reverse proxy (H-03).
3. Choose the global rate limit (H-05).
4. Run `npx @nestjs/observe link` or set production Observe keys if they are not set on the server.

**Before running more than one instance:**

- The socket.io Redis adapter (B-17/E-02).
- Redis throttler storage (H-04).

**Decisions needed:**

- C-01: how global roles target role notifications.
- C-02: which notification filters to support.
- B-14: how development email is kept from real recipients.

**Small fixes:** B-L1, B-L2, B-L3, C-03, G-04, F-02, and checking `BREVO_API_KEY` before sending.

**Contract steps (later migrations):**

- Drop `notifications.status` (C-04) and `users.refresh_token*` (D-02).
- Remove bcrypt once no `$2` hashes remain (D-04).

**Upstream:** TypeScript 7 support in the Nest CLI (G-06) and `pg` 9 with TypeORM (G-01).

**Unverified:**

- The Observe dashboard contents.
- Behaviour under real production load.
- Multi-instance socket delivery (known not to work yet).
