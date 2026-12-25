# Deployment

This file covers environment rules, Docker, release steps, reverse proxies, health checks, logs and metrics.

The [environment variables](../README.md#environment-variables) table lists every variable.

## Environment rules

The app checks its environment at startup (`src/config/env.validation.ts` and the readers in `src/config`). It refuses to start on an invalid value and names the variable, never the value.

| Variable                                       | Rule                                                                        |
| ---------------------------------------------- | --------------------------------------------------------------------------- |
| `NODE_ENV`                                     | `development`, `production` or `test`                                       |
| `TZ`                                           | `UTC`; production refuses any other zone                                    |
| `JWT_SECRET`, `OTP_HMAC_SECRET`                | Required; see [Secrets](secur.md#secrets-and-personal-data)                 |
| `JWT_ACCESS_EXPIRE`, `JWT_REFRESH_EXPIRE`      | Durations such as `15m`, `12h` or `30d`                                     |
| `DB_SSL`, `DB_MIGRATIONS_RUN`                  | `true` or `false`                                                           |
| `DATABASE_URL`                                 | `postgres://` or `postgresql://`, without `sslmode` or other TLS parameters |
| `REDIS_URL`                                    | `redis://` or `rediss://`                                                   |
| `SMTP_URL`                                     | `smtp://` or `smtps://`                                                     |
| `LOG_LEVEL`                                    | `error`, `warn`, `info`, `http`, `verbose`, `debug` or `silly`              |
| `TRUST_PROXY`                                  | A number, addresses or `false`; `true` is refused                           |
| `ALLOWED_ORIGINS`                              | Origins separated by commas, no empty entry and no `*`                      |
| Ports, `CACHE_TTL`, and other times and limits | Positive whole numbers                                                      |

`ALLOWED_ORIGINS` is required unless `NODE_ENV` is `development` or `test`, which default to `http://localhost:3000`, `http://localhost:4200` and `http://localhost:5173`. An unset `NODE_ENV` needs it too.

`.env` is loaded before anything reads the environment, and variables already set in the process win over it. An empty `FIREBASE_*` or `OBSERVE_*` value turns that feature off.

### Production

| Variable                | Value                                                                                           |
| ----------------------- | ----------------------------------------------------------------------------------------------- |
| `NODE_ENV`              | `production`                                                                                    |
| `DB_SSL`                | Leave unset, or `true`                                                                          |
| `DB_SSL_CA`             | The provider's CA certificate, when it is not publicly trusted                                  |
| `SMTP_URL`, `MAIL_FROM` | Required. Use `smtps://user:password@host:465`, or `smtp://...:587`, where STARTTLS is required |
| `ALLOWED_ORIGINS`       | Required. Your frontend origins, separated by commas                                            |
| `TRUST_PROXY`           | Matches the proxies in front of the app                                                         |

### Time zone

Everything runs in UTC: the app, the seed, the migrations and the database sessions.

- The app uses UTC when `TZ` is unset. The Docker image and `compose.yaml` set `TZ=UTC`; do the same wherever the platform sets another zone.
- At startup the app, the seed and the migration commands check the zone in effect. With `NODE_ENV=production` they refuse to start in any other zone. Elsewhere they log a warning.
- Every database connection uses a UTC session, whatever the server's own zone.
- Scheduled jobs name their zone, UTC, themselves.
- API responses and logs carry ISO 8601 times in UTC. Clients convert them; see [Dates and time zones](api.md#dates-and-time-zones).

### Database TLS

TLS is on by default in production and off elsewhere. `DB_SSL` overrides this. The server certificate is always verified, against `DB_SSL_CA` when set and otherwise against the public CAs Node trusts. `DB_SSL_CA` is a PEM certificate, and can be on one line with `\n` for line breaks. On Supabase, download it from Project Settings > Database > SSL Configuration.

### Push and telemetry

- **Push:** set `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY` from a Firebase service account. The key can be on one line with `\n` for line breaks. While any of the three is missing or empty, push is off.
- **NestJS Observe:** set `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET`. For local use, `npx @nestjs/observe link` writes them to `.env`. In production, use a key from the dashboard's API Keys page.

## Docker image

The `Dockerfile` builds on Node.js 26 with production dependencies only. It runs as the non-root `node` user, contains no `.env`, sets `NODE_ENV=production`, and checks `/health`.

```bash
docker build --build-arg GIT_SHA=$(git rev-parse HEAD) -t api-postgre-sql .
```

`GIT_SHA` becomes `OBSERVE_SERVICE_VERSION`, which tracks releases in Observe. On a platform that provides its own commit variable, Observe uses that.

## Release steps

For each release:

```bash
docker run --rm --env-file <production env file> api-postgre-sql npm run migration:run:prod   # before the new version starts
docker run --rm --env-file <production env file> api-postgre-sql npm run seed:prod            # after the first migration; safe to repeat
```

Then start the new version. More on both commands is in [database.md](database.md).

## Local stack with compose

`compose.yaml` runs PostgreSQL 17, Redis 7, a one-time migration and the app at `http://127.0.0.1:8000`. It is for development and testing only.

```bash
export LOCAL_POSTGRES_PASSWORD=$(openssl rand -hex 16)
export LOCAL_JWT_SECRET=$(openssl rand -base64 32)
export LOCAL_OTP_HMAC_SECRET=$(openssl rand -base64 32)
docker compose up -d --build
docker compose run --rm --no-deps -e SUPER_ADMIN_EMAIL=admin@local.test -e SUPER_ADMIN_PASSWORD=<password> app node dist/seed.js
docker compose down        # add -v to delete the local data
```

- Compose reads `.env` only for its own `LOCAL_*` variables. The app's settings there never reach the containers, so the stack cannot reach your real database, mail server or Firebase.
- Emails are only logged. Push and telemetry are off.
- The app containers run under an init process (`init: true`), so a stop during startup takes effect at once.
- `LOCAL_APP_PORT` changes the published port, and `LOCAL_ALLOWED_ORIGINS` the browser origins.

## Reverse proxy

`TRUST_PROXY` tells the app how far to trust `X-Forwarded-For` for the client address, which rate limits depend on.

| Value                  | When                               |
| ---------------------- | ---------------------------------- |
| `1` (default)          | One reverse proxy or load balancer |
| A number               | That many proxies                  |
| `10.0.0.0/8, loopback` | The proxies' addresses             |
| `false`                | Clients connect directly           |

Do not trust more proxies than really exist: a client could then send its own `X-Forwarded-For` and get a fresh rate limit with each address.

HTTP keep-alive lasts 65 seconds, longer than a typical load balancer's idle timeout. Socket.io clients should use the websocket transport; see [Socket.io](api.md#socketio).

## Health checks

| Endpoint      | Use       | Answers                                                                                                                   |
| ------------- | --------- | ------------------------------------------------------------------------------------------------------------------------- |
| `GET /health` | Liveness  | `200` while the process runs. It checks no dependency, so a database outage does not restart the app                      |
| `GET /ready`  | Readiness | `200` when the database answers within 1 second, otherwise `503`. Without Redis it stays `200` with the status `degraded` |

- Both are public, never rate-limited, and left out of request logs and traces.
- The body shows only each check's status. Failure details go to the server log.
- On `SIGTERM` both answer `503` for 3 seconds before the app closes, so the load balancer stops sending traffic first.

## Logs

Logs go to stdout only, and the platform collects them. With `NODE_ENV=production` every line is JSON; otherwise it is the readable Nest format. Times are ISO 8601 in UTC. `LOG_LEVEL` sets the level (`info` by default).

An unhandled rejection or uncaught exception is logged, then the app closes its connections, sends its last telemetry and exits with code 1, after at most 5 seconds. The process manager restarts it.

## Tracing

Requests, socket events, scheduled jobs, database queries, errors and logs are reported to [NestJS Observe](https://observe.nestjs.com) (`src/config/observe.config.ts`).

- Reporting is on when both Observe keys are set and `NODE_ENV` is not `test`.
- Every trace has an `environment` tag with the `NODE_ENV` value. Requests carry the signed-in user's id.
- Requests answered `400`, `401`, `403` or `404` keep their metrics but have no trace.
- A failing scheduled job is recorded with its error.

## Metrics

Defined in `src/shared/observability/app-metrics.service.ts`, with fixed labels only:

| Metric                                                   | Type                        | Labels                                                                                                           |
| -------------------------------------------------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `notification_deliveries_total`                          | Counter                     | `channel` (`socket`, `push`), `outcome` (`delivered`, `failed`)                                                  |
| `push_tokens_removed_total`                              | Counter                     |                                                                                                                  |
| `emails_total`                                           | Counter                     | `mail` (`welcome`, `reset-code`, `email-change-code`, `email-changed`), `outcome` (`sent`, `rejected`, `failed`) |
| `notifications_deleted_total`                            | Counter                     |                                                                                                                  |
| `outbox_failures_total`                                  | Counter                     | `topic`, `outcome` (`retried`, `dead_lettered`)                                                                  |
| `outbox_pending`, `outbox_dead_letters`, `outbox_lag_ms` | Gauge, sampled every minute |                                                                                                                  |

Outbox consumers send emails and deliver notifications outside traced operations. Monitor them with these metrics and the relay's warning log lines, and alert on `outbox_failures_total{outcome="dead_lettered"}`.

## Related files

- [database.md](database.md): migrations and seed
- [secur.md](secur.md): secrets and rate limits
- [background-work.md](background-work.md): what the outbox metrics measure
- [architecture.md](architecture.md#redis): behaviour while Redis is down
