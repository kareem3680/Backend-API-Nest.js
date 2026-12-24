# Backend-API Documentation

## Overview

This API is designed for the **Backend API Technology Platform**.
It is built using a **Multi-Tenant Architecture**, where each company operates in a completely isolated environment with its own data and users.

Built with **NestJS** + **TypeScript** and backed by **PostgreSQL**, on **Node.js 26** (LTS) or later.

> This document only covers the modules currently implemented and present in the Postman collection: **Identity**, **Forget Password**, **Super-Admin Dashboard**, **Admin Dashboard**, and **Notifications**.

---

# Architecture

A single NestJS 12 application (ESM, TypeScript 6), stateless so that several instances can run behind a load balancer:

| Folder                      | Contents                                                                                                                                                                                                                                                                |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/modules/identity`      | Sign-in and sessions (`auth`), password reset (`password`), the signed-in user's account and email change (`profile`), one-time codes and tokens (`verification`), companies (`companies`, super-admin dashboard), users (`users`, admin dashboard), and their entities |
| `src/modules/notifications` | Notifications, their targets and read state, the delivery consumers, the list cache and the retention job                                                                                                                                                               |
| `src/shared`                | Infrastructure the modules share: Redis cache, mail, push (FCM), Socket.io gateway and adapter, transactional outbox, locks, health probes, metrics                                                                                                                     |
| `src/common`                | Cross-cutting pieces: query DTOs, exception filter, guards, interceptors, logger and helpers                                                                                                                                                                            |
| `src/config`                | Typed readers of the environment variables (`emailConfig(configService)` and the like); a wrong value stops the app at startup                                                                                                                                          |
| `src/database`              | TypeORM data source, migrations and the super-admin seed                                                                                                                                                                                                                |
| `src/i18n`                  | Message catalogs (English and Arabic)                                                                                                                                                                                                                                   |

Each feature module follows controller → service → repository: controllers validate input with `class-validator` DTOs, permissions are declared on every route with `@nestjs/authorization` policies (`@Can()`), and every query is limited to the caller's company (see [Multi-Tenant Isolation](#multi-tenant-isolation)). Work that must follow a database change (notifications, emails) is written to the outbox in the same transaction and run by consumers after commit.

| Concern            | Package                                                                         |
| ------------------ | ------------------------------------------------------------------------------- |
| Database           | PostgreSQL through `@nestjs/typeorm` (TypeORM migrations, no `synchronize`)     |
| Sign-in, tokens    | `@nestjs/authentication` (scrypt password hashes, rotating refresh tokens)      |
| Permissions        | `@nestjs/authorization`                                                         |
| Cache, rate limits | Redis through `@nestjs/cache-manager` and `@nestjs/throttler`                   |
| Background work    | `@nestjs/outbox`, `@nestjs/schedule` with `@nestjs/locks`                       |
| Real time, push    | `@nestjs/websockets` (Socket.io with the Redis adapter), `firebase-admin` (FCM) |
| Email              | `@nestjs/mail` (SMTP)                                                           |
| Health, telemetry  | `@nestjs/terminus`, `@nestjs/observe`                                           |
| Messages           | `@nestjs/i18n`                                                                  |

All routes live under `/api/v1`, except the `/health` and `/ready` probes.

---

# Getting Started

Requirements: Node.js 26 or later, PostgreSQL, and Redis.

```bash
npm ci
cp .env.example .env        # then fill it in: see below
npm run migration:run       # builds, then applies the migrations to the database in .env
npm run seed                # creates the super admin (once)
npm run start:dev           # http://localhost:8000/api/v1
```

Dependencies run no install scripts they were not allowed to: `allowScripts` in `package.json` denies those of `protobufjs` (a version warning) and `@firebase/util` (browser-SDK defaults), which the server does not need. `npm install-scripts ls` lists any new package that asks to run one.

`.env.example` lists every variable the app reads, with a comment for each group. At least set `DATABASE_URL` (or the `DB_*` variables), `REDIS_URL`, `JWT_SECRET` (32 bytes or more), `OTP_HMAC_SECRET` (32 bytes or more, different from `JWT_SECRET`), `ALLOWED_ORIGINS`, and `SUPER_ADMIN_EMAIL` and `SUPER_ADMIN_PASSWORD` for the seed. Without an SMTP server keep `MAIL_TRANSPORT=log`. Push notifications need `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY` from a Firebase service account (the key may be on one line with `\n` escapes); without them push is off and sockets still deliver. Monitoring needs `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET`, written by `npx @nestjs/observe link`.

The app checks the environment when it starts (`src/config/env.validation.ts`) and refuses to start with an invalid value, naming the variable but never printing its value: `NODE_ENV` is `development`, `production` or `test`; ports, TTLs and limits are positive integers; `DB_SSL` and `DB_MIGRATIONS_RUN` are `true` or `false`; `DATABASE_URL`, `REDIS_URL` and `SMTP_URL` use their own schemes; `LOG_LEVEL` is a winston level; `JWT_SECRET` has at least 32 characters and `OTP_HMAC_SECRET` at least 32 bytes.

To try the whole stack without installing PostgreSQL or Redis, use `compose.yaml` (see [Running with Docker](#running-with-docker)).

---

# Roles

The system has three roles:

| Role          | Scope   | Description                                                                |
| ------------- | ------- | -------------------------------------------------------------------------- |
| `super-admin` | Global  | Manages the whole platform and all companies (tenants). Only one can exist |
| `admin`       | Global  | Manages regular users across all companies                                 |
| `user`        | Company | Uses the API within their own company                                      |

---

# Multi-Tenant Isolation

- The **Super Admin** is the only role allowed to create companies (Tenants).
- When a company is created, all users are automatically linked to that company.
- The `companyId` is taken from the signed-in user, so the client does not need to send it manually (except for global roles).
- `super-admin` and `admin` are global roles: they have no `companyId` and are not limited to one company. Regular users (`user`) are always scoped to their own company.
- Only `super-admin` can create admins, grant the `admin` role, or change, activate and deactivate `admin` and `super-admin` accounts. Nobody can change their own account through the admin dashboard.
- Activation and deactivation operations are available for both companies and users. Deactivating a user (or their company) ends their open WebSocket connections. Deactivating a user also removes their push device tokens. Changing a user's role reconnects their sockets so they join the rooms of the new role.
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

## Languages

Response messages (errors, validation errors and success messages) are in English (`en`, the default) or Arabic (`ar`), chosen by the request's `Accept-Language` header only ([`@nestjs/i18n`](https://docs.nestjs.com/application/i18n)). Regional tags match their language (`ar-EG` gets `ar`), q-values are honoured, and any other language gets English. Responses carry `Content-Language` and `Vary: Accept-Language`. Without the header, every message is the same English text as before.

- Catalogs live in `src/i18n/<locale>/*.json` (one file per namespace: `errors`, `messages`, `validation`, `mail`); keys are type-checked against the English files, and a test checks that every locale has every English key with the same placeholders.
- English validation errors keep class-validator's own wording; only `validation.json` of other locales translates the built-in constraints.
- The language is not stored per user. The reset-code, email-change code and email-changed emails use the language of the request that asked for them; the welcome email is always English.
- Socket.io error messages stay in English.

---

# Identity Module

| Endpoint                  | Method | Description                                   |
| ------------------------- | ------ | --------------------------------------------- |
| `/api/v1/auth/refresh`    | POST   | Exchange a refresh token for a new token pair |
| `/api/v1/auth/log-in`     | POST   | Login (email + password)                      |
| `/api/v1/auth/log-out`    | POST   | Logout                                        |
| `/api/v1/profile/me`      | GET    | Get current user data                         |
| `/api/v1/profile/me`      | PATCH  | Update name, phone and profile image          |
| `/api/v1/update-password` | PATCH  | Change current user's password                |

The email of the signed-in account changes through a verified code (see Email Change); `PATCH /profile/me` refuses an `email` field with `400`.

There is no self-registration: an `admin` or the `super-admin` creates users through `POST /api/v1/admin-dashboard`, and the seed script creates the `super-admin` (see Seeding the Super Admin).

## Log-In Request Example

```json
{
  "email": "admin@example.com",
  "password": "password000"
}
```

## Tokens and Sessions

- Authentication uses `@nestjs/authentication`. Log-in returns a JWT `accessToken` (`JWT_ACCESS_EXPIRE`, default 15m) and an opaque `refreshToken` (`JWT_REFRESH_EXPIRE`, default 30d). Only access tokens are accepted as `Authorization: Bearer` tokens and for WebSocket connections; only refresh tokens are accepted by `/auth/refresh`.
- Every request loads the user from the database: a deactivated user, a member of a suspended company, or a token issued before the last password change is refused at once. Tokens carry the sign-in time in milliseconds (`signed_in_at_ms`), so a sign-in made in the same second as a password change, just before it, is refused too; tokens issued before this claim existed fall back to the one-second `iat`.
- Account emails are case-insensitive: they are trimmed and lowercased on log-in, registration, password reset and email change, stored that way, and unique on `lower(email)`. Company emails are not account emails and keep their casing.
- `/auth/refresh` rotates the refresh token: it returns `{ accessToken, refreshToken, expiresIn }`, and the client must keep the new `refreshToken`. Each refresh token works once; presenting a used one again is treated as theft and ends that sign-in, so the client has to log in again.
- Each log-in is its own session, so a user can be signed in on several devices. Log-out ends every session of the user on all devices; a password change, a password reset, and deactivating the user or their company do the same. All of them also close the user's WebSocket connections.
- Refresh tokens are stored hashed in the `refresh_tokens` table. Tokens issued before the move to `@nestjs/authentication` are not accepted: users sign in again once after that deploy.
- A WebSocket connection is authenticated when it opens and again on every message, so a client must reconnect with a fresh access token once its token expires. A refused message gets an `exception` event (`{ status: 'error', message }`) instead of its reply.
- When an `fcmToken` is sent at log-in, that device token is removed from any other account, so push notifications follow the account currently signed in on the device.
- Passwords are hashed with scrypt (`PasswordHasher` from `@nestjs/authentication`); a hash made with weaker scrypt parameters is replaced at the next successful log-in. bcrypt hashes from before the switch are no longer accepted: such an account has to reset its password. Log-in takes the same time whether or not the email exists.
- Log-in is limited to 10 requests per minute per IP. `JWT_SECRET` is required and must be at least 32 bytes (`openssl rand -base64 32`): the app refuses to start otherwise. `JWT_ACCESS_EXPIRE` and `JWT_REFRESH_EXPIRE` take durations such as `15m`, `12h` or `30d`.

---

# Forget Password Module (OTP)

| Endpoint                                    | Method | Description                       |
| ------------------------------------------- | ------ | --------------------------------- |
| `/api/v1/forget-password/send-reset-code`   | POST   | Send reset code to email          |
| `/api/v1/forget-password/resend-reset-code` | POST   | Resend reset code                 |
| `/api/v1/forget-password/verify-reset-code` | POST   | Verify reset code                 |
| `/api/v1/forget-password/reset-password`    | PUT    | Reset password after verification |

- `send-reset-code` and `resend-reset-code` always answer with the same success response, whether or not the email is registered, and equally fast: the email is sent in the background. A code is sent only to accounts that can sign in (not to a deactivated account or a member of a suspended company), at most once every 2 minutes and 5 times per hour. `resend-reset-code` works only while a code is pending.
- The code is generated when the email is sent, and only its hash is stored. If sending fails and is retried, the retry sends a new code that replaces the old one. A request not sent within 10 minutes is dropped; the user asks again.
- The 6-digit code expires after 10 minutes, is invalidated after 5 wrong attempts, and can be verified once. `verify-reset-code` answers with a `verificationToken`: `reset-password` needs it, for the same email, within 10 minutes, and it works once (see One-Time Codes and Tokens). A code sent before the account was deactivated, or before its company was suspended, can no longer be verified or used.
- New passwords (reset, change, and accounts created by an admin) have 8 to 128 characters with at least one letter and one number. Existing passwords keep working.
- Wrong attempts are counted in Redis. While Redis is unavailable, `verify-reset-code` answers `500` and checks no code, so the attempt limit is never skipped.
- These endpoints are limited to 5 requests per minute per IP.

## Verify Reset Code Request Example

```json
{
  "email": "user@example.com",
  "resetCode": "123456"
}
```

## Verify Reset Code Response Example

```json
{
  "status": "success",
  "message": "Reset code verified successfully",
  "verificationToken": "Zk3...43 characters"
}
```

## Reset Password Request Example

```json
{
  "email": "user@example.com",
  "verificationToken": "Zk3...43 characters",
  "newPassword": "NewPassword1",
  "confirmNewPassword": "NewPassword1"
}
```

---

# Email Change

| Endpoint                               | Method | Description                     |
| -------------------------------------- | ------ | ------------------------------- |
| `/api/v1/profile/me/send-email-code`   | POST   | Email a code to the new address |
| `/api/v1/profile/me/verify-email-code` | POST   | Verify the code, get a token    |
| `/api/v1/profile/me/change-email`      | PUT    | Change the email with the token |

For the signed-in user only. `send-email-code` takes `{ "newEmail", "currentPassword" }`: a wrong password answers `401`, and the current email or one already in use answers `400`. The 6-digit code goes to the new address, so the user proves they own it; a new request replaces the pending one, at most once every 2 minutes and 5 times per hour (then `429`). `verify-email-code` takes `{ "code" }` and answers with a `verificationToken`; `change-email` takes `{ "verificationToken" }` and returns the updated profile. Codes and tokens follow the same rules as for password reset.

After the change, pending reset codes and tokens end (they belonged to the old address), a notice goes to the old address, and existing sessions stay signed in. Each of these routes allows 5 requests a minute.

## One-Time Codes and Tokens

Password reset and email change share one mechanism (`src/modules/identity/verification`):

- A request stores a pending row in `verification_codes`, one per user and purpose (`password-reset` or `email-change`), and queues the email through the outbox. The code is made when the email is sent; only an HMAC-SHA-256 of the user id, the purpose and the code, keyed with `OTP_HMAC_SECRET`, is stored, so a leaked table cannot be brute-forced offline and a code never matches another user or purpose. `OTP_HMAC_SECRET` is required, at least 32 bytes and different from `JWT_SECRET` (`openssl rand -base64 32`); the app refuses to start otherwise. Changing it invalidates the codes pending at that moment, not the tokens.
- Verifying the code issues a token of 32 random bytes (43 base64url characters), valid 10 minutes, bound to the user and the purpose. Only a SHA-256 of the purpose and the token is stored, so a reset token never matches an email change, nor the reverse. One code yields one token, even under concurrent requests: verifying clears the code as it stores the token, and the token replaces any earlier one, so at most one token per user and purpose is valid.
- The operation spends the token in its own transaction: deleting the row is the check, so a token works once, and of two concurrent uses only one gets through. A wrong, used or expired token answers `400`.
- A new password-reset request replaces the pending code but keeps a token already verified, usable until it expires or is spent: the reset is requested without signing in, so someone who only knows the address cannot take that token away. A burned, expired or replaced code leaves the token as it is. A new email-change request replaces both code and token, since the new address changes with it. A password change, a password reset or an email change deletes every pending code and token of the user.
- What remains: someone who knows an address can still use up its hourly reset quota (5 requests, 2 minutes apart) or burn its pending codes with wrong guesses, delaying a reset; they cannot take over the account, which needs the code from the mailbox. No CAPTCHA for now.
- Tokens are never logged.

## Change Email Request Example

```json
{
  "verificationToken": "Zk3...43 characters"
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
  "role": "",
  "companyId": ""
}
```

`admin` and `super-admin` have no company of their own, so they send the `companyId` of the user's company when creating a `user`.

## Update User Role Request Example

```json
{
  "role": "user",
  "companyId": ""
}
```

`companyId` is sent only when an `admin` becomes a `user`: the account joins that company, which must be active, and gets the company's next job id. A `user` promoted to `admin` leaves their company and job id. Sending `companyId` for any other change, or leaving it out when it is needed, answers `400`.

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

Who receives a notification:

- `toUser` lists users by id. Ids that don't exist are left out; when the notification belongs to a company, so are users of other companies. The response's `toUser` holds the users actually kept.
- `toRole` reaches the users with that role inside the notification's company. A notification sent by a global role (`super-admin`, `admin`) belongs to no company unless the body names one in `companyId`, so a role target needs `companyId`: without it the request answers `400`, and an unknown `companyId` answers `404`.

Read state is tracked per recipient: when one user reads a notification, it stays unread for every other recipient. A user's notifications are those sent to them directly (`toUser`) and those sent to their role inside their company (`toRole`); the list, unread count, `mark/{notificationId}` and `mark-all` all cover both. Each listed notification's `status` (`read` or `unread`) is the caller's own, and the list can be filtered by read state (`?status=unread` or `?status=read`), `?module=` and `?importance=` (`low`, `medium` or `high`). Besides pagination, sorting, field selection, date range and search, these are the only filters this list accepts; other query keys answer `400`. Like every other endpoint, notification responses are wrapped as `{ "status": "success", "data": { ... } }`.

## Notification Delivery Methods

| Method        | Description                                 |
| ------------- | ------------------------------------------- |
| **Socket.io** | Real-time notifications for connected users |
| **FCM**       | Push notifications for mobile devices       |

`/notifications/send` saves the notification and answers `201` with the same body as before; delivery runs right after, in the background (usually within a second). The notification and its delivery message are written in one transaction, so a saved notification is always delivered, also after a restart. Recipients are resolved at delivery time, within the notification's company, and only accounts that can sign in receive anything: deactivated users and members of a suspended company get no socket event and no push. FCM sends go out in batches of 500, and a device token is removed only when FCM reports it as unregistered or invalid. A failed push is logged, not retried, so devices that already got it are not notified twice.

Notifications older than 90 days, read or unread, are deleted every day at 03:00 UTC (see [Background Work](#background-work)).

## Create Notification Request Example

```json
{
  "title": "Test Notification",
  "message": "Hello",
  "module": "system",
  "importance": "low",
  "toRole": ["user"],
  "companyId": "5a0e9c62-4f43-4a8f-9d8e-2f1f0b0d6c11"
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
- The welcome, reset-code, email-change code and email-changed emails are sent in the background, through the outbox.

---

# Email

Emails are sent with [`@nestjs/mail`](https://docs.nestjs.com/application/mail), from outbox consumers only. Templates live in `src/shared/email/templates` (a shared `layout.html`, and an `.html` and a `.txt` part per mail, with `.ar.html`/`.ar.txt` variants and a right-to-left `layout.ar.html` for Arabic); values are HTML-escaped, and the build copies the templates to `dist`. The HTML uses table layout with inline styles, which most mail clients render (Gmail and Outlook among them), and narrows to one column on phones; the reset code is shown as a large block on its own. Every mail also has a plain-text part. To preview a change, render the mail with `Mailer.render` (as `reset-code.mail.spec.ts` does) and open the HTML in a browser.

| Variable          | Meaning                                                                                                                                            |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MAIL_TRANSPORT`  | `smtp` sends through `SMTP_URL`; `log` only logs recipient and subject. Default `smtp` in production, where `log` is refused, and `log` elsewhere. |
| `SMTP_URL`        | `smtps://user:password@host:465`, or `smtp://...:587` (STARTTLS required). Needed with `smtp`.                                                     |
| `MAIL_FROM`       | Sender address. Required in production.                                                                                                            |
| `MAIL_BRAND_NAME` | Sender name and email header. Default `Backend API`.                                                                                               |

Any SMTP provider works (Amazon SES, Postmark, SendGrid, Resend, Brevo and others all offer SMTP).

---

# Rate Limits

Every HTTP route is limited per client address and per route with [`@nestjs/throttler`](https://docs.nestjs.com/security/rate-limiting): `THROTTLE_LIMIT` requests per `THROTTLE_TTL` milliseconds (default 100 per minute). Log-in allows 10 attempts a minute, and each `/forget-password/*` route and email-change route 5 a minute. Over the limit the API answers `429` with a `Retry-After` header (seconds). `/health` and `/ready` are never limited.

- The client address comes from `X-Forwarded-For` as far as `TRUST_PROXY` allows (Express `trust proxy`). The default, `1`, trusts one reverse proxy or load balancer: the address it added. Set the number of proxies when there are more, or their addresses (`10.0.0.0/8, loopback`), and `false` when clients connect directly. A setting that trusts more hops than really exist lets a client send its own `X-Forwarded-For` and get a fresh limit with each address; `true` is refused at startup for that reason.
- Counters live in Redis, shared by every instance, in a fixed window per client, route and limit; past the limit the client is blocked for the rest of the window. While Redis is unavailable each instance counts in its own memory, so limits still hold per instance; requests do not wait for Redis to reconnect.

---

# Background Work

Work that must happen after a database change uses a transactional outbox ([`@nestjs/outbox`](https://docs.nestjs.com/reliability/outbox)): the message is written in the same transaction as the change, and a relay in each instance publishes it after commit, with retries and a dead-letter table. Its tables live in the `nest_outbox` schema, created by our TypeORM migrations (the store does not migrate itself).

| Topic                                 | Written by                                                   | Consumers                                  |
| ------------------------------------- | ------------------------------------------------------------ | ------------------------------------------ |
| `notification.created`                | `POST /notifications/send`                                   | `notification-socket`, `notification-push` |
| `user.created`                        | `POST /admin-dashboard`                                      | `welcome-email`                            |
| `password.reset-code-requested`       | `POST /forget-password/send-reset-code`, `resend-reset-code` | `reset-code-email`                         |
| `profile.email-change-code-requested` | `POST /profile/me/send-email-code`                           | `email-change-code-email`                  |
| `profile.email-changed`               | `PUT /profile/me/change-email`                               | `email-changed-email`                      |

Messages carry ids only; consumers load the record and resolve recipients from the database. The one exception is `profile.email-changed`, which carries the old address: it is no longer in the database once the change commits. A message is retried up to 20 times with growing delays, then moved to `nest_outbox.dead_letters`; an email the mail server refuses for good (an SMTP 5xx reply, a bad address or template) goes there at once. Each send is one attempt: the outbox is the only retry layer, and the outbox aborts a send that outlives its handler timeout.

Scheduled jobs (`@nestjs/schedule`) run on one instance at a time and never overlap, through [`@nestjs/locks`](https://docs.nestjs.com/reliability/locks) with locks in the `locks` table:

| Job                      | When            | What                                                                                           |
| ------------------------ | --------------- | ---------------------------------------------------------------------------------------------- |
| `notification-retention` | 03:00 UTC daily | Deletes notifications older than 90 days, 1,000 per statement; their read state goes with them |
| `outbox-housekeeping`    | 03:00 UTC daily | Deletes outbox inbox entries older than 30 days and dead letters older than 14 days            |

A `super-admin` can inspect and requeue dead letters:

| Endpoint                                          | Method | Description                                                                |
| ------------------------------------------------- | ------ | -------------------------------------------------------------------------- |
| `/api/v1/outbox/dead-letters?topic=&page=&limit=` | GET    | Dead letters, newest first (`limit` up to 100, default 10)                 |
| `/api/v1/outbox/dead-letters/:id`                 | GET    | One dead letter: payload (ids only), attempts, last error, history, reason |
| `/api/v1/outbox/dead-letters/:id/requeue`         | POST   | Moves it back to the outbox with a fresh retry budget: `{ "requeued": 1 }` |

A requeued message keeps its id, so a consumer that already processed it skips it.

---

# Logging and Monitoring

Logs go to stdout only; the platform collects them. With `NODE_ENV=production` every line is JSON, otherwise it is the readable Nest format. `NODE_ENV` must be set in the process environment for this, not only in `.env`. `LOG_LEVEL` sets the level (`info` by default). Logs carry ids, never emails, IP addresses, user agents, tokens or query strings.

Requests, socket events, scheduled jobs, database queries, errors and logs are reported to [NestJS Observe](https://observe.nestjs.com) through `@nestjs/observe` (`src/config/observe.config.ts`):

- Reporting is on when `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` are set and `NODE_ENV` is not `test`. `npx @nestjs/observe link` writes a key pair into `.env` for local use; in production, set a key from the dashboard's API Keys page in the platform's secrets.
- Every trace is tagged with `environment` (the `NODE_ENV` value), and requests with the signed-in user's id.
- Requests answered `400`, `401`, `403` or `404` keep their metrics but no trace.
- Releases come from the platform's commit variable; in an image built by your own CI, set `OBSERVE_SERVICE_VERSION` to the commit.

Custom metrics, with fixed labels only:

| Metric                                                   | Type                        | Labels                                                                                                           |
| -------------------------------------------------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `notification_deliveries_total`                          | counter                     | `channel` (`socket`, `push`), `outcome` (`delivered`, `failed`)                                                  |
| `push_tokens_removed_total`                              | counter                     |                                                                                                                  |
| `emails_total`                                           | counter                     | `mail` (`welcome`, `reset-code`, `email-change-code`, `email-changed`), `outcome` (`sent`, `rejected`, `failed`) |
| `notifications_deleted_total`                            | counter                     |                                                                                                                  |
| `outbox_failures_total`                                  | counter                     | `topic`, `outcome` (`retried`, `dead_lettered`)                                                                  |
| `outbox_pending`, `outbox_dead_letters`, `outbox_lag_ms` | gauge, sampled every minute |                                                                                                                  |

A failing scheduled job throws out of its handler, so Observe records the failed run with its error. Outbox consumers (welcome and reset-code emails, notification delivery) run in the outbox relay, which Observe does not trace, so their errors cannot be captured as error events: a failure shows up as the relay's warning log line and in `outbox_failures_total`, and a message that runs out of retries also in `outbox_dead_letters`. Alert on `outbox_failures_total{outcome="dead_lettered"}`.

An unhandled rejection or uncaught exception is logged, then the app shuts down (closing connections and sending the last telemetry) and exits with code 1, after at most 5 seconds. The process manager restarts it.

---

# Health Checks and Caching

Two public probes ([`@nestjs/terminus`](https://docs.nestjs.com/reliability/terminus)) are served outside `/api/v1`, without authentication or rate limiting, and are kept out of request logs and Observe traces:

| Endpoint      | Use       | Answers                                                                                                  |
| ------------- | --------- | -------------------------------------------------------------------------------------------------------- |
| `GET /health` | Liveness  | `200` while the process runs; it checks no dependency, so a database outage never restarts the app       |
| `GET /ready`  | Readiness | `200` when the database answers within 1 s; `503` when it does not. Without Redis: `200` with `degraded` |

The body lists only each check's status (`{ "status": "ok", "checks": { "database": "up", "cache": "up" } }`); failure details go to the server log. On `SIGTERM` both answer `503` for 3 seconds before the app closes, so a load balancer stops sending traffic first. HTTP keep-alive lasts 65 seconds, longer than a load balancer's idle timeout.

Redis (`REDIS_URL`) is a shared cache for notification lists and unread counts, and holds the attempt counters of reset and email-change codes. It is optional for everything else: while it is down, cached requests read from the database without waiting for Redis, `/ready` reports `degraded`, and the client reconnects in the background. At startup the app waits up to `REDIS_CONNECT_TIMEOUT` (5000 ms by default) for the first connection; a remote Redis (a hosted one such as Redis Cloud) needs several hundred milliseconds for it. A Redis that stops answering costs each call at most 500 ms (the command timeout).

With several instances, Redis also carries Socket.io traffic between them ([`@socket.io/redis-adapter`](https://docs.nestjs.com/websockets/adapter)): a notification or a forced disconnect (log-out, password change, deactivation) reaches the user's sockets on every instance. While Redis is down each instance still serves and disconnects its own sockets. Clients connect with `transports: ['websocket']`, or the load balancer needs sticky sessions.

---

# Running with Docker

The `Dockerfile` builds a production image on Node.js 26 (the version `package.json` requires): production dependencies only, run as the non-root `node` user, no `.env` inside, with a health check on `/health`. Configure it with environment variables; `NODE_ENV=production` is set in the image, so the database connection uses TLS and verifies the server certificate: set `DB_SSL_CA` to your provider's CA certificate when it is not publicly trusted (Supabase: Project Settings > Database > SSL Configuration). `DATABASE_URL` must not contain `sslmode` or other TLS parameters; the app refuses to start if it does. Pass the commit for release tracking in Observe:

```bash
docker build --build-arg GIT_SHA=$(git rev-parse HEAD) -t api-postgre-sql .
docker run --rm --env-file <production env file> api-postgre-sql npm run migration:run:prod   # release step
docker run --rm --env-file <production env file> api-postgre-sql npm run seed:prod            # once, after the first migration
```

`compose.yaml` runs a local full stack for development and testing only: PostgreSQL 17, Redis 7, a one-shot migration and the app on `http://127.0.0.1:8000`. Compose reads `.env` only to fill in its `${...}` variables; none of the app's settings there reach the containers, so the stack cannot reach Supabase, an SMTP server or Firebase: emails are only logged (recipient and subject), and push and Observe stay off. It needs two variables of its own, from the shell or `.env`:

```bash
export LOCAL_JWT_SECRET=$(openssl rand -base64 32)
export LOCAL_OTP_HMAC_SECRET=$(openssl rand -base64 32)
docker compose up -d --build
docker compose run --rm --no-deps -e SUPER_ADMIN_EMAIL=admin@local.test -e SUPER_ADMIN_PASSWORD=<password> app node dist/seed.js
docker compose down        # add -v to delete the local data
```

`LOCAL_APP_PORT` changes the published port and `LOCAL_ALLOWED_ORIGINS` the allowed browser origins. The stack runs the app with `NODE_ENV=development`; the local PostgreSQL has no TLS (`DB_SSL` is off outside production).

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

A database created by the former `synchronize` mode is adopted as-is: the initial migration detects the existing tables and only records itself. Later migrations add the `notification_reads` table (backfilled from the old shared `status` column for direct recipients) and re-enable users that were deactivated only because their company was suspended (they stay blocked until the company is reactivated). The `refresh_tokens` table holds hashed refresh tokens for `@nestjs/authentication`. The `OutboxSchema` migration creates the `nest_outbox` schema with the SQL of `@nestjs/outbox` (schema version 1), and `LocksAndNotificationRetention` adds the `locks` table, its fencing-token sequence and an index on `notifications.created_at`.

`NormalizedTables` moves list columns into tables of their own and copies the data over: device tokens to `user_fcm_tokens` (a token held by several accounts goes to the one updated last), notification targets to `notification_target_users` and `notification_target_roles` (ids of users that no longer exist are dropped), and the reset-code columns to `password_reset_codes` and `password_reset_requests`. It then drops those columns, the unused `notifications.status` and the unused `users.refresh_token*` columns. Its `down` copies the data back. `ForeignKeysAndUniqueIndexes` adds foreign keys on `notifications.company_id`, `notifications.from_user_id`, `companies.created_by` and `companies.updated_by` (references to rows that no longer exist are set to null first), drops unique indexes that duplicated unique constraints, and allows only one `super-admin` with a partial unique index. It stops, and the whole run rolls back, while more than one `super-admin` exists: change the role of the others first.

`VerificationCodes` replaces `password_reset_codes` with `verification_codes` (one row per user and purpose, with the token) and renames `password_reset_requests` to `verification_requests` with a `purpose` column, keeping the request history so throttling continues. Pending reset codes are not carried over: a user in the middle of a reset when it is deployed asks for a new code. Its `down` restores the old tables, empty of codes.

`NormalizeUserEmails` trims and lowercases `users.email` (and pending `verification_codes.new_email`) and adds the unique index `users_email_lower_idx` on `lower(email)`. It first looks for accounts whose emails differ only in case or spaces; if any exist it stops with their user ids (no addresses) and changes nothing, and they must be resolved by hand: it never merges, renames or deletes accounts. Check before deploying with this read-only query:

```sql
SELECT lower(btrim(email)) AS normalized, array_agg(id ORDER BY created_at) AS ids, count(*)
FROM users WHERE email IS NOT NULL GROUP BY 1 HAVING count(*) > 1;
```

Its `down` drops the index only: the original casing is not kept, so emails stay lowercased.

The app refuses to start while the `nest_outbox` schema is behind the installed `@nestjs/outbox`. After upgrading that package, add a migration with the new statements from `PostgresOutboxStore.migrationSql({ from: <current version> })` (`npx @nestjs/outbox sql` prints them).

## Seeding the Super Admin

`npm run seed` (built, `.env` loaded) or `npm run seed:prod` (from `dist`) creates the `super-admin` account from `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD` and `SUPER_ADMIN_NAME` (default `Super Admin`). Email and password have no defaults; the password follows the API's rule (8 to 128 characters with a letter and a number) and is stored as a scrypt hash.

- When a `super-admin` already exists, the seed changes nothing and exits successfully, so it is safe to run on every release. To change that account's password, use the API.
- The `super-admin` cannot be deactivated or demoted through the API (nobody changes their own account, and only the super admin manages admins). If it was deactivated in the database, a plain run reports it and leaves it as it is; `npm run seed -- --reactivate` (or `node dist/seed.js --reactivate`) reactivates it, keeps its password and revokes its earlier sign-ins. It never creates a second `super-admin`.
- It stops with an error when the email belongs to another user, or when the database is unreachable (no retries).
- It starts only the database connection: no HTTP server, outbox relay, scheduled jobs or telemetry. It does not run migrations, so run them first.

# Testing

```bash
npm test            # unit tests (Vitest)
npm run test:e2e    # end-to-end tests against PostgreSQL and Redis
```

The e2e tests need a disposable PostgreSQL and Redis. They never read `.env`: with `NODE_ENV=test` the app ignores the env file, and `test/setup-e2e.ts` points it at local services (override with `E2E_DATABASE_URL` and `E2E_REDIS_URL`). Emails are captured by `@nestjs/mail`'s `InMemoryMailTransport` (`ctx.mailbox`), and FCM and Observe stay disabled. The outbox relay runs as in production, so tests wait for background delivery; `test/lock-store.e2e-spec.ts` runs the `@nestjs/locks` store contract against PostgreSQL (about 30 seconds, mostly real-time expiry cases).

```bash
docker run -d --rm --name api-e2e-pg -e POSTGRES_USER=e2e -e POSTGRES_PASSWORD=e2e -e POSTGRES_DB=e2e -p 127.0.0.1:55432:5432 postgres:17-alpine
docker run -d --rm --name api-e2e-redis -p 127.0.0.1:56379:6379 redis:7-alpine
npm run test:e2e
docker stop api-e2e-pg api-e2e-redis
```

Never point the e2e tests at a shared or production database: they apply the migrations on startup and write test data.

`test/authorization.e2e-spec.ts` calls every route as a guest, a user, an admin and the super admin, and fails when a route or socket handler declares no permission (`@Can()`, `@Can.Anyone()` or `@Public()`) or is missing from its matrix. Add new routes to it.

## Postman

`Multi-Tenant API postgreSQL.postman_collection.json` covers every route. Its environment needs `MainHost` (for example `http://localhost:8000`), plus `EMAIL` and `PASSWORD` for Log-In (keep them in the environment, never in the collection); Log-In stores `JWT` and `REFRESH_TOKEN` in it. Record ids are collection variables: Create Company sets `{{companyId}}`, Create User and Create User In Company set `{{userId}}`, Create Notification and Send Notification set `{{notificationId}}`, and Get Dead Letters sets `{{deadLetterId}}` from the first dead letter, which the requests on a single record then use. Every request sends `Accept-Language: {{language}}`; the `language` collection variable is `en` by default; set it to `ar` for Arabic, or define `language` in your environment, which takes precedence. A request's own header value can also be changed on that request alone.
