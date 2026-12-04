# Backend-API Documentation

## Overview

This API is designed for the **Backend API Technology Platform**.
It is built using a **Multi-Tenant Architecture**, where each company operates in a completely isolated environment with its own data and users.

Built with **NestJS** + **TypeScript** and backed by **PostgreSQL**.

> This document only covers the modules currently implemented and present in the Postman collection: **Identity**, **Forget Password**, **Super-Admin Dashboard**, **Admin Dashboard**, and **Notifications**.

---

# Roles

The system has three roles:

| Role          | Scope   | Description                                            |
| ------------- | ------- | ------------------------------------------------------ |
| `super-admin` | Global  | Manages the whole platform and all companies (tenants) |
| `admin`       | Global  | Manages regular users across all companies             |
| `user`        | Company | Uses the API within their own company                  |

---

# Multi-Tenant Isolation

- The **Super Admin** is the only role allowed to create companies (Tenants).
- When a company is created, all users are automatically linked to that company.
- The `companyId` is taken from the signed-in user, so the client does not need to send it manually (except for global roles).
- `super-admin` and `admin` are global roles: they have no `companyId` and are not limited to one company. Regular users (`user`) are always scoped to their own company.
- Only `super-admin` can create admins, grant the `admin` role, or change, activate and deactivate `admin` and `super-admin` accounts. Nobody can change their own account through the admin dashboard.
- Activation and deactivation operations are available for both companies and users. Deactivating a user (or their company) ends their open WebSocket connections.
- Deactivating a company blocks sign-in, token refresh, API calls and WebSocket connections for all of its users without changing their own `active` flag, and new users cannot be added to it. Reactivating the company restores access only for users who are individually active.

---

# Common Features

Endpoints that return lists support the following query features:

| Feature         | Description                  | Example                                            |
| --------------- | ---------------------------- | -------------------------------------------------- |
| Pagination      | Split results into pages     | `?page=1&limit=10`                                 |
| Sorting         | Sort results by a field      | `?sort=-createdAt` or `?sort=jobId`                |
| Field Selection | Return only specific fields  | `?fields=name,phone`                               |
| Filtering       | Filter by exact match        | `?active=true`                                     |
| Range Filtering | Filter by numeric ranges     | `?filters[jobId][gte]=120&filters[jobId][lte]=200` |
| Date Range      | Filter by date interval      | `?from=2025-01-01&to=2025-12-31`                   |
| Search          | Text search in string fields | `?keyword=john`                                    |

Sorting, field selection and filtering accept only the entity's own fields (camelCase or snake_case names). Unknown fields, and secret fields such as passwords, tokens and reset codes, are rejected with `400`. `limit` is capped at 100.

---

# Identity Module

| Endpoint                  | Method | Description                                   |
| ------------------------- | ------ | --------------------------------------------- |
| `/api/v1/auth/refresh`    | POST   | Exchange a refresh token for a new token pair |
| `/api/v1/auth/sign-up`    | POST   | Register a new user                           |
| `/api/v1/auth/log-in`     | POST   | Login (email + password)                      |
| `/api/v1/auth/log-out`    | POST   | Logout                                        |
| `/api/v1/profile/me`      | GET    | Get current user data                         |
| `/api/v1/profile/me`      | PATCH  | Update current user data                      |
| `/api/v1/update-password` | PATCH  | Change current user's password                |

## Sign-Up Request Example

```json
{
  "name": "Admin Name",
  "email": "admin@example.com",
  "profileImage": "",
  "phone": "+11234567890",
  "password": "Password000",
  "passwordConfirmation": "Password000",
  "position": "Director"
}
```

## Log-In Request Example

```json
{
  "email": "admin@example.com",
  "password": "password000"
}
```

## Tokens and Sessions

- Authentication uses `@nestjs/authentication`. Log-in returns a JWT `accessToken` (`JWT_ACCESS_EXPIRE`, default 15m) and an opaque `refreshToken` (`JWT_REFRESH_EXPIRE`, default 30d). Only access tokens are accepted as `Authorization: Bearer` tokens and for WebSocket connections; only refresh tokens are accepted by `/auth/refresh`.
- Every request loads the user from the database: a deactivated user, a member of a suspended company, or a token issued before the last password change is refused at once.
- `/auth/refresh` rotates the refresh token: it returns `{ accessToken, refreshToken, expiresIn }`, and the client must keep the new `refreshToken`. Each refresh token works once; presenting a used one again is treated as theft and ends that sign-in, so the client has to log in again.
- Each log-in is its own session, so a user can be signed in on several devices. Log-out ends every session of the user on all devices; a password change, a password reset, and deactivating the user or their company do the same. All of them also close the user's WebSocket connections.
- Refresh tokens are stored hashed in the `refresh_tokens` table. Tokens issued before the move to `@nestjs/authentication` are not accepted: users sign in again once after that deploy.
- A WebSocket connection is authenticated when it opens and again on every message, so a client must reconnect with a fresh access token once its token expires. A refused message gets an `exception` event (`{ status: 'error', message }`) instead of its reply.
- When an `fcmToken` is sent at log-in, that device token is removed from any other account, so push notifications follow the account currently signed in on the device.
- Passwords are hashed with scrypt (`PasswordHasher` from `@nestjs/authentication`). Accounts created before the switch keep their bcrypt hash until their next successful log-in, which replaces it with a scrypt hash. Log-in takes the same time whether or not the email exists.
- Log-in is limited to 10 requests per minute per IP. `JWT_SECRET` is required and must be at least 32 bytes (`openssl rand -base64 32`): the app refuses to start otherwise. `JWT_ACCESS_EXPIRE` and `JWT_REFRESH_EXPIRE` take durations such as `15m`, `12h` or `30d`.

---

# Forget Password Module (OTP)

| Endpoint                                    | Method | Description                       |
| ------------------------------------------- | ------ | --------------------------------- |
| `/api/v1/forget-password/send-reset-code`   | POST   | Send reset code to email          |
| `/api/v1/forget-password/resend-reset-code` | POST   | Resend reset code                 |
| `/api/v1/forget-password/verify-reset-code` | POST   | Verify reset code                 |
| `/api/v1/forget-password/reset-password`    | PUT    | Reset password after verification |

- `send-reset-code` and `resend-reset-code` always answer with the same success response, whether or not the email is registered. A code is sent only to existing accounts, at most once every 2 minutes and 5 times per hour.
- The 6-digit code expires after 10 minutes and is invalidated after 5 wrong attempts. The reset must happen before the code expires.
- These endpoints are limited to 5 requests per minute per IP.

## Verify Reset Code Request Example

```json
{
  "email": "user@example.com",
  "resetCode": "123456"
}
```

## Reset Password Request Example

```json
{
  "email": "user@example.com",
  "newPassword": "NewPassword1",
  "confirmNewPassword": "NewPassword1"
}
```

---

# Super-Admin Dashboard (Tenant Management)

Only accessible by `super-admin`.

| Endpoint                                   | Method | Description                                            |
| ------------------------------------------ | ------ | ------------------------------------------------------ |
| `/api/v1/companies`                        | POST   | Create a new company (Tenant)                          |
| `/api/v1/companies`                        | GET    | Get all companies                                      |
| `/api/v1/companies/{companyId}`            | GET    | Get single company details                             |
| `/api/v1/companies/{companyId}`            | PATCH  | Update company                                         |
| `/api/v1/companies/{companyId}`            | DELETE | Delete company (hard delete, with all associated data) |
| `/api/v1/companies/deactivate/{companyId}` | PATCH  | Deactivate company                                     |
| `/api/v1/companies/activate/{companyId}`   | PATCH  | Activate company                                       |
| `/api/v1/companies/{companyId}/users`      | GET    | Get all users for a specific company                   |
| `/api/v1/admin-dashboard`                  | POST   | Create an `admin` user (global, not tied to a company) |

## Create Company Request Example

```json
{
  "name": "Company Legal Name",
  "nameAr": "",
  "nameEn": "Company Legal Name (EN)",
  "email": "info@company.com",
  "phone": "+11234567890",
  "whatsapp": "+11234567890",
  "commercialRegisterNumber": "1010234567",
  "country": "Country Name",
  "politicalManager": "Manager Full Name",
  "activityType": "Marketing",
  "legalData": "License number 98765, issued by the Ministry of Commerce",
  "taxNumber": "123456789",
  "legalEntityName": "Legal Entity Name",
  "city": "City Name",
  "legalState": "Active"
}
```

## Create Admin Request Example

`admin` is a global role: a `companyId` sent for it is ignored. Only `super-admin` can create one.

```json
{
  "name": "Platform Admin",
  "email": "admin@company.com",
  "profileImage": "",
  "phone": "+11234567890",
  "password": "Password000",
  "passwordConfirmation": "Password000",
  "position": "Admin",
  "role": "admin"
}
```

---

# Admin Dashboard (User Management)

Accessible by `admin` and `super-admin` (both global). An `admin` can manage only regular users; see the rules under Multi-Tenant Isolation.

| Endpoint                                      | Method | Description                          |
| --------------------------------------------- | ------ | ------------------------------------ |
| `/api/v1/admin-dashboard`                     | POST   | Create a new user inside the company |
| `/api/v1/admin-dashboard`                     | GET    | Get all users                        |
| `/api/v1/admin-dashboard/{userId}`            | GET    | Get specific user                    |
| `/api/v1/admin-dashboard/{userId}`            | PATCH  | Update user role                     |
| `/api/v1/admin-dashboard/deactivate/{userId}` | PATCH  | Deactivate user                      |
| `/api/v1/admin-dashboard/activate/{userId}`   | PATCH  | Activate user                        |

## Create User Request Example

```json
{
  "name": "",
  "email": "",
  "phone": "",
  "password": "",
  "passwordConfirmation": "",
  "position": "",
  "role": ""
}
```

---

# Notifications Module

| Endpoint                                      | Method | Description                                   |
| --------------------------------------------- | ------ | --------------------------------------------- |
| `/api/v1/notifications`                       | POST   | Create notification in database only          |
| `/api/v1/notifications/send`                  | POST   | Create and queue delivery (Socket + FCM Push) |
| `/api/v1/notifications`                       | GET    | Get all notifications with read/unread stats  |
| `/api/v1/notifications/unread/count`          | GET    | Get unread notifications count                |
| `/api/v1/notifications/mark-all`              | PATCH  | Mark all notifications as read                |
| `/api/v1/notifications/mark/{notificationId}` | PATCH  | Mark specific notification as read            |

Read state is tracked per recipient: when one user reads a notification, it stays unread for every other recipient. A user's notifications are those sent to them directly (`toUser`) and those sent to their role inside their company (`toRole`); the list, unread count, `mark/{notificationId}` and `mark-all` all cover both. Each listed notification's `status` (`read` or `unread`) is the caller's own, and the list can be filtered with `?status=unread` or `?status=read`. Like every other endpoint, notification responses are wrapped as `{ "status": "success", "data": { ... } }`.

## Notification Delivery Methods

| Method        | Description                                 |
| ------------- | ------------------------------------------- |
| **Socket.io** | Real-time notifications for connected users |
| **FCM**       | Push notifications for mobile devices       |

`/notifications/send` saves the notification and answers `201` with the same body as before; delivery runs right after, in the background (usually within a second). The notification and its delivery message are written in one transaction, so a saved notification is always delivered, also after a restart. Recipients are resolved at delivery time, within the notification's company. FCM sends go out in batches of 500, and a device token is removed only when FCM reports it as unregistered or invalid. A failed push is logged, not retried, so devices that already got it are not notified twice.

Notifications older than 90 days, read or unread, are deleted every day at 03:00 UTC (see [Background Work](#background-work)).

## Create Notification Request Example

```json
{
  "title": "Test Notification",
  "message": "Hello",
  "module": "system",
  "importance": "low",
  "toRole": ["admin"]
}
```

## Send Notification Request Example

```json
{
  "title": "Test Notification",
  "message": "Hello",
  "module": "system",
  "importance": "low",
  "toUser": ["c224f2a4-2828-496d-866a-1acb9dc1f4e9"]
}
```

---

# Role-Based Access Control (RBAC)

| Role          | Companies   | Users (Admin Dashboard)       | Notifications | Scope   |
| ------------- | ----------- | ----------------------------- | ------------- | ------- |
| `super-admin` | Full Access | Full Access (all companies)   | Full Access   | Global  |
| `admin`       | No Access   | Regular users (all companies) | Full Access   | Global  |
| `user`        | No Access   | No Access                     | Own (read)    | Company |

Permissions are enforced with `@nestjs/authorization`, which denies any route that declares no check:

- `CompanyPolicy`: `/companies/*` is for `super-admin`.
- `UserManagementPolicy`: `/admin-dashboard/*` is for `super-admin` and `admin`; only `super-admin` grants the `admin` role or manages admin accounts, and nobody changes their own account there.
- `NotificationPolicy`: sending is for `super-admin` and `admin`; reading needs a global role or a company.
- Own-account routes (`/profile/me`, `/update-password`, `/auth/log-out`) and socket messages are open to any signed-in user, who only acts on their own account.

No credentials answers `401`; a signed-in user without the permission gets `403`.

---

# Notes

- The access token identifies the user; the company context comes from the user's record, loaded on every request.
- The client never sends `companyId` manually (except for `super-admin`, which must send it when creating company-specific resources).
- Only `super-admin` can create, activate, deactivate, or hard-delete companies.
- `admin` accounts manage regular users across all companies; only `super-admin` manages `admin` accounts.
- WebSocket connections are accepted only from `ALLOWED_ORIGINS` (browser clients) and need an access token.
- Notifications are delivered via both Socket.io (real-time) and FCM (push notifications).
- The welcome email after sign-up or user creation is sent in the background; reset-code emails are sent during the request.

---

# Background Work

Work that must happen after a database change uses a transactional outbox ([`@nestjs/outbox`](https://docs.nestjs.com/reliability/outbox)): the message is written in the same transaction as the change, and a relay in each instance publishes it after commit, with retries and a dead-letter table. Its tables live in the `nest_outbox` schema, created by our TypeORM migrations (the store does not migrate itself).

| Topic                  | Written by                                    | Consumers                                  |
| ---------------------- | --------------------------------------------- | ------------------------------------------ |
| `notification.created` | `POST /notifications/send`                    | `notification-socket`, `notification-push` |
| `user.created`         | `POST /auth/sign-up`, `POST /admin-dashboard` | `welcome-email`                            |

Messages carry ids only; consumers load the record and resolve recipients from the database. A message is retried up to 20 times with growing delays, then moved to `nest_outbox.dead_letters`; an email the provider rejects (4xx) goes there at once. Email requests time out after 10 seconds.

Scheduled jobs (`@nestjs/schedule`) run on one instance at a time and never overlap, through [`@nestjs/locks`](https://docs.nestjs.com/reliability/locks) with locks in the `locks` table:

| Job                      | When            | What                                                                                           |
| ------------------------ | --------------- | ---------------------------------------------------------------------------------------------- |
| `notification-retention` | 03:00 UTC daily | Deletes notifications older than 90 days, 1,000 per statement; their read state goes with them |
| `outbox-housekeeping`    | 03:00 UTC daily | Deletes outbox inbox entries older than 30 days and dead letters older than 14 days            |

---

# Database Migrations

The schema is managed by TypeORM migrations in `src/database/migrations`; `synchronize` is off in every environment. The CLI reads the same connection settings as the app (`DATABASE_URL` or `DB_*`, from the environment or `.env`), so check which database `.env` points at before running any of these:

```bash
npm run migration:show                                        # list applied and pending migrations
npm run migration:run                                         # apply pending migrations
npm run migration:revert                                      # revert the last migration
npm run migration:generate -- src/database/migrations/<Name>  # generate from entity changes
```

After generating a migration, read its SQL and add the class to `src/database/migrations/index.ts`. Run migrations as a release step before starting the new version, or set `DB_MIGRATIONS_RUN=true` to apply them on startup when only one instance starts at a time.

A database created by the former `synchronize` mode is adopted as-is: the initial migration detects the existing tables and only records itself. Later migrations add the `notification_reads` table (backfilled from the old shared `status` column for direct recipients) and re-enable users that were deactivated only because their company was suspended (they stay blocked until the company is reactivated). The old `notifications.status` column is no longer used and will be dropped in a later migration. The `refresh_tokens` table holds hashed refresh tokens for `@nestjs/authentication`. The `OutboxSchema` migration creates the `nest_outbox` schema with the SQL of `@nestjs/outbox` (schema version 1), and `LocksAndNotificationRetention` adds the `locks` table, its fencing-token sequence and an index on `notifications.created_at`.

The app refuses to start while the `nest_outbox` schema is behind the installed `@nestjs/outbox`. After upgrading that package, add a migration with the new statements from `PostgresOutboxStore.migrationSql({ from: <current version> })` (`npx @nestjs/outbox sql` prints them).

# Testing

```bash
npm test            # unit tests (Vitest)
npm run test:e2e    # end-to-end tests against PostgreSQL and Redis
```

The e2e tests need a disposable PostgreSQL and Redis. They never read `.env`: with `NODE_ENV=test` the app ignores the env file, and `test/setup-e2e.ts` points it at local services (override with `E2E_DATABASE_URL` and `E2E_REDIS_URL`). Emails are captured in memory, and FCM and Observe stay disabled. The outbox relay runs as in production, so tests wait for background delivery; `test/lock-store.e2e-spec.ts` runs the `@nestjs/locks` store contract against PostgreSQL (about 30 seconds, mostly real-time expiry cases).

```bash
docker run -d --rm --name api-e2e-pg -e POSTGRES_USER=e2e -e POSTGRES_PASSWORD=e2e -e POSTGRES_DB=e2e -p 127.0.0.1:55432:5432 postgres:17-alpine
docker run -d --rm --name api-e2e-redis -p 127.0.0.1:56379:6379 redis:7-alpine
npm run test:e2e
docker stop api-e2e-pg api-e2e-redis
```

Never point the e2e tests at a shared or production database: they apply the migrations on startup and write test data.

`test/authorization.e2e-spec.ts` calls every route as a guest, a user, an admin and the super admin, and fails when a route or socket handler declares no permission (`@Can()`, `@Can.Anyone()` or `@Public()`) or is missing from its matrix. Add new routes to it.
