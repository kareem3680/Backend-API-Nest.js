# Architecture

This file covers the code structure, layers, request flow, module boundaries, and how Redis and several instances work together.

The API is one NestJS 12 application (ESM, TypeScript 6). It keeps no session state in memory, so several instances can run behind a load balancer.

## Folders

| Folder                      | Contents                                                                                               |
| --------------------------- | ------------------------------------------------------------------------------------------------------ |
| `src/modules/identity`      | Accounts, sessions and companies (see below)                                                           |
| `src/modules/notifications` | Notifications, their targets and read state, delivery consumers, list cache and retention job          |
| `src/shared`                | Infrastructure: cache, database base class, email, health, locks, observability, outbox, push, sockets |
| `src/common`                | Query DTOs, exception filter, throttler guard, interceptors, logger and helpers                        |
| `src/config`                | One typed reader per topic, such as `emailConfig(configService)`, and the startup environment check    |
| `src/database`              | TypeORM data source, migrations and the super-admin seed                                               |
| `src/i18n`                  | Message catalogs in English and Arabic                                                                 |
| `test`                      | End-to-end tests                                                                                       |

`src/main.ts` starts the app. Its first import, `src/config/load-env.ts`, loads `.env` and sets the time zone. `src/app.setup.ts` applies the HTTP setup shared with the e2e tests. `src/app.module.ts` is the root module.

### Identity module

| Folder         | Responsibility                                                 |
| -------------- | -------------------------------------------------------------- |
| `auth`         | Log-in, token refresh, log-out, and the check of every session |
| `password`     | Password reset and password change                             |
| `profile`      | The signed-in user's account and email change                  |
| `verification` | One-time codes and tokens, used by `password` and `profile`    |
| `companies`    | Tenant management                                              |
| `users`        | User management (`/admin-dashboard`)                           |
| `entities`     | The TypeORM entities of these folders                          |

## Layers

Each feature follows controller → service → repository:

- **Controllers** validate input with DTOs, declare the permission, and call one service method.
- **Services** hold the business rules and coordinate the steps.
- **Repositories** extend `src/shared/database/base.repository.ts` and hold the queries, including the company scope.
- **Policies** (`policies/`) hold the permission rules.
- **Consumers** (`consumers/`) run work after the database change commits.

## Request flow

1. `helmet`, compression and CORS.
2. Rate limit (`src/common/guards/http-throttler.guard.ts`).
3. Authentication: the token is verified and the user is loaded with their company (`src/modules/identity/auth/providers/jwt-auth.provider.ts`).
4. Authorization: the policy declared with `@Can()`.
5. Validation: DTOs through the global `I18nValidationPipe`.
6. Controller → service → repository.
7. `TransformInterceptor` wraps the result in the [response envelope](api.md#response-format).
8. `HttpExceptionFilter` turns any error into the error envelope, in the request's language, and logs it once.

All routes are under `/api/v1`, except the `/health` and `/ready` probes.

Work that must follow a database change, such as emails and notification delivery, goes through the outbox. See [background-work.md](background-work.md).

## Module boundaries

- Feature modules use `shared` and `common`. Infrastructure modules (cache, email, push, sockets) are global, so features inject them directly.
- `notifications` uses the users repository of `identity` to resolve recipients.
- `identity` uses only the `Notification` entity, to remove a company's notifications when the company is deleted.
- The socket gateway and the dead-letter policy in `shared` use the `User` entity for the signed-in user.
- Features send email only through `EmailSender`, and push only through the abstract `PushSender`.

## Packages by concern

| Concern            | Package                                                                         |
| ------------------ | ------------------------------------------------------------------------------- |
| Database           | `@nestjs/typeorm` with PostgreSQL                                               |
| Sign-in and tokens | `@nestjs/authentication`                                                        |
| Permissions        | `@nestjs/authorization`                                                         |
| Cache, rate limits | `@nestjs/cache-manager`, `@nestjs/throttler`                                    |
| Background work    | `@nestjs/outbox`, `@nestjs/schedule`, `@nestjs/locks`                           |
| Real time, push    | `@nestjs/websockets` (Socket.io with the Redis adapter), `firebase-admin` (FCM) |
| Email              | `@nestjs/mail`                                                                  |
| Health, telemetry  | `@nestjs/terminus`, `@nestjs/observe`                                           |
| Messages           | `@nestjs/i18n`                                                                  |

## Redis

| Use                                           | While Redis is down                                                    |
| --------------------------------------------- | ---------------------------------------------------------------------- |
| Cache of notification lists and unread counts | Requests read from the database, without waiting                       |
| Rate-limit and password-attempt counters      | Each instance counts in its own memory                                 |
| Socket.io traffic between instances           | Each instance serves and disconnects its own sockets                   |
| Wrong-attempt counters of one-time codes      | No code is checked; see [secur.md](secur.md#one-time-codes-and-tokens) |

- At startup the app waits up to `REDIS_CONNECT_TIMEOUT` (5000 ms by default) for the first connection, then starts anyway. The client reconnects in the background.
- A Redis that stops answering costs each call at most 500 ms.
- Notification lists are cached for 5 minutes and unread counts for 1 minute (`src/modules/notifications/notifications.service.ts`). `CACHE_TTL` is the default for entries that set no time of their own.

## Several instances

- **Sockets:** `src/shared/socket/socket-io.adapter.ts` sends events through Redis. A notification or a forced disconnect reaches the user's sockets on every instance.
- **Rate limits:** counters are shared (`src/shared/cache/redis-throttler.storage.ts`).
- **Scheduled jobs:** each job runs on one instance at a time, using locks in PostgreSQL.
- **Outbox:** every instance runs a relay.

## Message catalogs

Catalogs are in `src/i18n/<locale>/`, one file per namespace: `errors`, `messages`, `validation` and `mail`.

- Keys are type-checked against the English files. `src/i18n/catalogs.spec.ts` checks that every locale has every English key with the same placeholders.
- English validation errors use class-validator's own wording. Other locales translate the built-in constraints in their `validation.json`.
- The language of a request comes from its header. See [Languages](api.md#languages).

## Related files

- [patterns.md](patterns.md): design patterns and where they are
- [decisions.md](decisions.md): decisions behind this structure
- [database.md](database.md): tables and transactions
- [background-work.md](background-work.md): outbox, emails and jobs
- [deployment.md](deployment.md): running it
