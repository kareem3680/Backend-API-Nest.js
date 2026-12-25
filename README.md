# Multi-Tenant Backend API

A REST API where each company (tenant) has its own isolated users and notifications. Global administrators manage companies and users from one place.

## Key features

- Tenant isolation, with the company taken from the signed-in user
- Three roles: `super-admin`, `admin` and `user`
- JWT access tokens with rotating refresh tokens
- Password reset and email change with one-time codes
- Notifications in real time (Socket.io) and by push (Firebase)
- Reliable background emails and delivery, with retries
- Rate limits shared between instances, and a limit on password guessing
- Messages in English and Arabic
- Health probes, structured logs, tracing and metrics

## Tech stack

| Area                   | Technology                          |
| ---------------------- | ----------------------------------- |
| Runtime                | Node.js 26, TypeScript 6 (ESM)      |
| Framework              | NestJS 12                           |
| Database               | PostgreSQL with TypeORM             |
| Cache and coordination | Redis                               |
| Real time and push     | Socket.io, Firebase Cloud Messaging |
| Tests                  | Vitest, Supertest                   |
| Containers             | Docker, Docker Compose              |

## Quick start

You need Node.js 26 or later, PostgreSQL and Redis.

```bash
npm ci
cp .env.example .env        # then edit it, see below
npm run migration:run       # create the tables
npm run seed                # create the super admin
npm run start:dev           # http://localhost:8000/api/v1
```

In `.env`:

1. Set `DATABASE_URL` (or the `DB_*` values) to an existing, empty database.
2. Set `JWT_SECRET` and `OTP_HMAC_SECRET` to two different values from `openssl rand -base64 32`. The app refuses to start without them.
3. Set `SUPER_ADMIN_EMAIL` and `SUPER_ADMIN_PASSWORD` (your own password).

Everything else has a working default. Push notifications, email and telemetry stay off until you set their values.

To run everything in containers instead, see [Local stack with compose](docs/deployment.md#local-stack-with-compose).

## Environment variables

`.env.example` lists them all, with every secret left empty. Value rules are in [Environment rules](docs/deployment.md#environment-rules).

| Name                             | Required       | Purpose                                                           |
| -------------------------------- | -------------- | ----------------------------------------------------------------- |
| `NODE_ENV`                       | No             | `development` (default), `production` or `test`                   |
| `TZ`                             | No             | Time zone (default `UTC`; production refuses any other)           |
| `PORT`                           | No             | HTTP port (default 8000)                                          |
| `ALLOWED_ORIGINS`                | Yes            | Frontend origins, comma-separated (dev and test: localhost)       |
| `TRUST_PROXY`                    | No             | Reverse proxies in front of the app (default 1)                   |
| `LOG_LEVEL`                      | No             | Log level (default `info`)                                        |
| `DATABASE_URL`                   | Yes, or `DB_*` | PostgreSQL connection. Takes precedence over the five below       |
| `DB_HOST`                        | No             | Database host                                                     |
| `DB_PORT`                        | No             | Database port                                                     |
| `DB_USERNAME`                    | No             | Database user                                                     |
| `DB_PASSWORD`                    | No             | Database password                                                 |
| `DB_DATABASE`                    | No             | Database name                                                     |
| `DB_SSL`                         | No             | Database TLS. On by default in production only                    |
| `DB_SSL_CA`                      | No             | CA certificate, for servers that require TLS with a private CA    |
| `DB_MIGRATIONS_RUN`              | No             | Apply migrations at startup (default `false`)                     |
| `REDIS_URL`                      | No             | Redis connection (default `redis://localhost:6379`)               |
| `REDIS_CONNECT_TIMEOUT`          | No             | Wait for Redis at startup, in ms (default 5000)                   |
| `CACHE_TTL`                      | No             | Default cache lifetime, in seconds (default 3600)                 |
| `JWT_SECRET`                     | Yes            | Signs access tokens. At least 32 bytes                            |
| `JWT_ACCESS_EXPIRE`              | No             | Access token lifetime (default `15m`)                             |
| `JWT_REFRESH_EXPIRE`             | No             | Refresh token lifetime (default `30d`)                            |
| `OTP_HMAC_SECRET`                | Yes            | Protects one-time codes. At least 32 bytes, not `JWT_SECRET`      |
| `MAIL_TRANSPORT`                 | No             | `smtp`, or `log` to only log emails. Production uses `smtp`       |
| `SMTP_URL`                       | With `smtp`    | Mail server                                                       |
| `MAIL_FROM`                      | In production  | Sender address                                                    |
| `MAIL_BRAND_NAME`                | No             | Sender name and email header (default `Backend API`)              |
| `THROTTLE_TTL`                   | No             | Rate-limit window, in ms (default 60000)                          |
| `THROTTLE_LIMIT`                 | No             | Requests per window, client and route (default 100)               |
| `SUPER_ADMIN_NAME`               | No             | Name used by the seed (default `Super Admin`)                     |
| `SUPER_ADMIN_EMAIL`              | For the seed   | Email of the super admin                                          |
| `SUPER_ADMIN_PASSWORD`           | For the seed   | Password: 8 to 128 characters with a letter and a number          |
| `SOCKET_RATE_LIMIT_WINDOW_MS`    | No             | Socket rate-limit window, in ms (default 60000)                   |
| `SOCKET_RATE_LIMIT_MAX_COUNT`    | No             | Messages per window and connection (default 20)                   |
| `SOCKET_RATE_LIMITER_CLEANUP_MS` | No             | How often old socket counters are cleared, in ms (default 300000) |
| `SOCKET_RATE_LIMITER_TTL_MS`     | No             | Age at which a socket counter is cleared, in ms (default 600000)  |
| `FIREBASE_PROJECT_ID`            | For push       | Firebase service account                                          |
| `FIREBASE_CLIENT_EMAIL`          | For push       | Firebase service account                                          |
| `FIREBASE_PRIVATE_KEY`           | For push       | Firebase service account                                          |
| `OBSERVE_APP_KEY`                | For telemetry  | NestJS Observe key                                                |
| `OBSERVE_APP_SECRET`             | For telemetry  | NestJS Observe secret                                             |
| `OBSERVE_SERVICE_VERSION`        | No             | Release shown in Observe. The Docker build sets it                |

## Common commands

| Command                    | Does                                                                        |
| -------------------------- | --------------------------------------------------------------------------- |
| `npm run start:dev`        | Run in watch mode                                                           |
| `npm run build`            | Build to `dist`                                                             |
| `npm run start:prod`       | Run the build                                                               |
| `npm test`                 | Unit tests                                                                  |
| `npm run test:e2e`         | End-to-end tests; needs [test containers](docs/testing.md#end-to-end-tests) |
| `npm run lint`             | Lint                                                                        |
| `npm run format`           | Format                                                                      |
| `npm run migration:show`   | List migrations                                                             |
| `npm run migration:run`    | Apply migrations                                                            |
| `npm run migration:revert` | Revert the last migration                                                   |
| `npm run seed`             | Create the super admin                                                      |

## Endpoint reference

**Signed in** means any role. Examples and error codes are in [docs/api.md](docs/api.md).

### Service

| Method | Path      | Auth/Role | Description                |
| ------ | --------- | --------- | -------------------------- |
| GET    | `/api/v1` | Public    | Confirm the API is running |
| GET    | `/health` | Public    | Liveness probe             |
| GET    | `/ready`  | Public    | Readiness probe            |

### Authentication

| Method | Path                   | Auth/Role | Description                                   |
| ------ | ---------------------- | --------- | --------------------------------------------- |
| POST   | `/api/v1/auth/log-in`  | Public    | Log in with email and password                |
| POST   | `/api/v1/auth/refresh` | Public    | Exchange a refresh token for a new token pair |
| POST   | `/api/v1/auth/log-out` | Signed in | Log out on all devices                        |

### Password reset

| Method | Path                                        | Auth/Role | Description                            |
| ------ | ------------------------------------------- | --------- | -------------------------------------- |
| POST   | `/api/v1/forget-password/send-reset-code`   | Public    | Email a reset code                     |
| POST   | `/api/v1/forget-password/resend-reset-code` | Public    | Email a new code for a pending request |
| POST   | `/api/v1/forget-password/verify-reset-code` | Public    | Exchange the code for a token          |
| PUT    | `/api/v1/forget-password/reset-password`    | Public    | Set a new password with the token      |

### Profile

| Method | Path                                   | Auth/Role | Description                       |
| ------ | -------------------------------------- | --------- | --------------------------------- |
| GET    | `/api/v1/profile/me`                   | Signed in | Get your profile                  |
| PATCH  | `/api/v1/profile/me`                   | Signed in | Update your name, phone and image |
| PUT    | `/api/v1/profile/me/push-device`       | Signed in | Register your device for push     |
| POST   | `/api/v1/profile/me/send-email-code`   | Signed in | Email a code to your new address  |
| POST   | `/api/v1/profile/me/verify-email-code` | Signed in | Exchange the code for a token     |
| PUT    | `/api/v1/profile/me/change-email`      | Signed in | Change your email with the token  |
| PATCH  | `/api/v1/update-password`              | Signed in | Change your password              |

### Companies

| Method | Path                                       | Auth/Role     | Description                               |
| ------ | ------------------------------------------ | ------------- | ----------------------------------------- |
| POST   | `/api/v1/companies`                        | `super-admin` | Create a company                          |
| GET    | `/api/v1/companies`                        | `super-admin` | List companies                            |
| GET    | `/api/v1/companies/{companyId}`            | `super-admin` | Get a company                             |
| PATCH  | `/api/v1/companies/{companyId}`            | `super-admin` | Update a company                          |
| DELETE | `/api/v1/companies/{companyId}`            | `super-admin` | Permanently delete a company and its data |
| PATCH  | `/api/v1/companies/deactivate/{companyId}` | `super-admin` | Suspend a company                         |
| PATCH  | `/api/v1/companies/activate/{companyId}`   | `super-admin` | Reactivate a company                      |
| GET    | `/api/v1/companies/{companyId}/users`      | `super-admin` | List a company's users                    |

### Users

| Method | Path                                          | Auth/Role              | Description                                          |
| ------ | --------------------------------------------- | ---------------------- | ---------------------------------------------------- |
| POST   | `/api/v1/admin-dashboard`                     | `admin`, `super-admin` | Create a user; only `super-admin` creates an `admin` |
| GET    | `/api/v1/admin-dashboard`                     | `admin`, `super-admin` | List users                                           |
| GET    | `/api/v1/admin-dashboard/{userId}`            | `admin`, `super-admin` | Get a user                                           |
| PATCH  | `/api/v1/admin-dashboard/{userId}`            | `admin`, `super-admin` | Change a user's role                                 |
| PATCH  | `/api/v1/admin-dashboard/deactivate/{userId}` | `admin`, `super-admin` | Deactivate a user                                    |
| PATCH  | `/api/v1/admin-dashboard/activate/{userId}`   | `admin`, `super-admin` | Activate a user                                      |

### Notifications

| Method | Path                                          | Auth/Role              | Description                               |
| ------ | --------------------------------------------- | ---------------------- | ----------------------------------------- |
| POST   | `/api/v1/notifications`                       | `admin`, `super-admin` | Save a notification without delivering it |
| POST   | `/api/v1/notifications/send`                  | `admin`, `super-admin` | Save a notification and deliver it        |
| GET    | `/api/v1/notifications`                       | Signed in              | List your notifications                   |
| GET    | `/api/v1/notifications/unread/count`          | Signed in              | Count your unread notifications           |
| PATCH  | `/api/v1/notifications/mark-all`              | Signed in              | Mark all as read                          |
| PATCH  | `/api/v1/notifications/mark/{notificationId}` | Signed in              | Mark one as read                          |

### Dead letters

| Method | Path                                       | Auth/Role     | Description                          |
| ------ | ------------------------------------------ | ------------- | ------------------------------------ |
| GET    | `/api/v1/outbox/dead-letters`              | `super-admin` | List background messages that failed |
| GET    | `/api/v1/outbox/dead-letters/{id}`         | `super-admin` | Get one failed message               |
| POST   | `/api/v1/outbox/dead-letters/{id}/requeue` | `super-admin` | Send it back for processing          |

## Documentation

| File                                               | Covers                                                          |
| -------------------------------------------------- | --------------------------------------------------------------- |
| [docs/architecture.md](docs/architecture.md)       | Folders, layers, request flow, module boundaries and Redis      |
| [docs/decisions.md](docs/decisions.md)             | Architecture decisions and their trade-offs                     |
| [docs/patterns.md](docs/patterns.md)               | Design patterns and where they are used                         |
| [docs/secur.md](docs/secur.md)                     | Roles, isolation, sessions, passwords, codes and rate limits    |
| [docs/database.md](docs/database.md)               | Schema, relations, transactions, migrations and seed            |
| [docs/api.md](docs/api.md)                         | Request and response examples, errors, list queries and sockets |
| [docs/background-work.md](docs/background-work.md) | Outbox, notification delivery, emails and scheduled jobs        |
| [docs/testing.md](docs/testing.md)                 | Unit and end-to-end tests, and Postman                          |
| [docs/deployment.md](docs/deployment.md)           | Environment rules, Docker, health checks, logs and metrics      |
