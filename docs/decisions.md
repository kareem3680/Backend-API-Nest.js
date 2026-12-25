# Decisions

This file records the architecture decisions in effect, with their context, alternatives and trade-offs.

## Tenancy and access

### One database for all tenants

- **Decision:** All companies share one PostgreSQL database and schema. Tenant data carries a `company_id`.
- **Reason:** Business requirement.

### Tenant taken from the signed-in user

- **Context:** All companies share one database, and tenant data carries a `company_id`.
- **Decision:** The company comes from the user's record, loaded on every request, never from the client.
- **Trade-offs:** One extra database read per request. In return, a deactivated user or suspended company is blocked at once.

### Global admins

- **Decision:** `admin` is a platform-wide role without a company. Only the `super-admin` manages admins.
- **Reason:** Business requirement.
- **Trade-offs:** Global roles must name the company when they create a `user` or notify a role.

### Permissions denied by default

- **Decision:** `@nestjs/authorization` policies. A handler that declares no permission is denied.
- **Alternatives:** The custom roles guard and company guards used before.
- **Trade-offs:** Every new route needs an explicit declaration.

### No self-registration

- **Context:** No client used public sign-up.
- **Decision:** Global roles create users, and the seed script creates the `super-admin`.

### Suspension checked on the company

- **Context:** Suspending a company must block its users, and reactivating it must not enable users who were deactivated individually.
- **Decision:** Every session check looks at the company's `active` flag. The users' own flags do not change.
- **Alternatives:** Writing `active = false` on every user of the company.

### Permanent company deletion

- **Decision:** Deleting a company removes it with its users and notifications, in one transaction.
- **Reason:** Business requirement.
- **Trade-offs:** It cannot be undone. Deactivating is the reversible option.

## Sign-in and codes

### Rotating refresh tokens

- **Decision:** Short-lived JWT access tokens, with refresh tokens stored hashed in PostgreSQL. Each works once, and reusing one ends that sign-in.
- **Trade-offs:** Clients must save the new refresh token after every refresh.

### Session version in the tokens

- **Context:** Ending a session must stop access tokens at once, not when they expire.
- **Decision:** Each user has a `session_version`, carried by every token and compared on every request. Log-out, password changes, deactivation and suspension raise it.
- **Alternatives:** A list of revoked tokens, which would need its own store and clean-up.
- **Trade-offs:** Log-out ends every device of the user, not one.

### Password guessing limited per address

- **Context:** A limit per account alone would let anyone lock an owner out.
- **Decision:** Failed log-ins are counted per email and client address. Checks of the current password are counted per user, who is already signed in.
- **Trade-offs:** Guesses spread over many addresses are slowed, not stopped.

### scrypt password hashes

- **Decision:** `PasswordHasher` from `@nestjs/authentication`, which uses scrypt. An unknown email runs the same check, so timing does not reveal accounts.
- **Alternatives:** bcrypt, used before.

### Verification token after the code

- **Context:** Verifying a code and changing the account are two requests. The second must prove that the same person made the first.
- **Decision:** A correct code returns a random token, bound to the user and purpose, which the change spends in its own transaction.
- **Trade-offs:** The client carries one more value between steps.

### Keyed hash for one-time codes

- **Context:** A 6-digit code has too few values for a plain hash.
- **Decision:** Codes are stored as an HMAC keyed with `OTP_HMAC_SECRET`, which must differ from `JWT_SECRET`.
- **Trade-offs:** One more required secret. Changing it cancels pending codes.

### A reset request keeps a verified token

- **Context:** Anyone who knows an address can request a password reset.
- **Decision:** A new reset request replaces the pending code but not a token already verified. A new email-change request replaces both, because the token carries the new address.

### Same answer for unknown emails

- **Context:** The reset routes are public and must not reveal which emails are registered.
- **Decision:** They always give the same answer. The email is sent through the outbox, so the response time is the same too.
- **Trade-offs:** The caller does not learn about a sending error.

## Background work

### Transactional outbox

- **Context:** Emails and notifications must not be lost when the app stops after saving.
- **Decision:** The message is written in the same transaction as the change, and consumers run after commit.
- **Trade-offs:** Delivery is at least once and happens slightly after the response.

### Ids in outbox messages

- **Context:** Messages stay in the database, also as dead letters.
- **Decision:** Payloads hold ids, and consumers load the rest. One-time codes are never stored. The email-changed notice carries the old address, which exists nowhere else after the change.

### One retry layer for emails

- **Decision:** `@nestjs/mail` sends once. The outbox does all retries, and a permanent refusal goes straight to the dead letters.

### Failed pushes are not retried

- **Context:** One push message goes to many devices.
- **Decision:** Failures are logged and counted only.
- **Alternatives:** Retrying the message, which would push again to devices that already got it.

### Outbox schema in our migrations

- **Decision:** The SQL of `@nestjs/outbox` is copied into a TypeORM migration, and the package does not migrate itself. `migration:run` is the only way the schema changes.
- **Alternatives:** Letting the package create its tables at startup.
- **Trade-offs:** Upgrading the package may need a new migration.

### Job locks in PostgreSQL

- **Decision:** A TypeORM lock store for `@nestjs/locks`. Expiry uses the database clock, so every instance agrees on it.

### Notification retention

- **Decision:** Notifications are deleted after 90 days, read or unread, in batches of 1,000 to keep each statement short.
- **Reason:** Business requirement.

## Data

### Migrations only

- **Decision:** Explicit TypeORM migrations, with `synchronize` off everywhere. The first migration adopts a database that already has the tables.
- **Alternatives:** TypeORM `synchronize`, used before.

### UTC everywhere

- **Decision:** The app, database sessions and jobs run in UTC, and every date and time column is `timestamptz`. Production refuses to start in another zone.
- **Reason:** A stored time must not depend on the zone of the machine that wrote it.
- **Trade-offs:** Clients convert times for display.

### Read state per recipient

- **Context:** One notification can reach many users.
- **Decision:** `notification_reads` holds one row per user and notification.
- **Alternatives:** One shared `status` column, used before.

### Lists in their own tables

- **Decision:** Device tokens and notification targets are rows with foreign keys.
- **Alternatives:** List columns on `users` and `notifications`, used before.

## Infrastructure

### Redis is optional, except for code attempts

- **Context:** The cache only saves database work. The attempt counter protects one-time codes.
- **Decision:** Without Redis the app keeps serving and reports `degraded`. Code checks are refused instead of skipping the limit.

### Own Redis storage for rate limits

- **Context:** Limits must be shared by all instances, and `@nestjs/throttler` ships no Redis storage.
- **Decision:** `src/shared/cache/redis-throttler.storage.ts`, with an in-memory fallback.
- **Alternatives:** The community storage, which needs `ioredis` and NestJS 11 or older.

### Database certificate always verified

- **Decision:** TLS always verifies the server certificate. TLS parameters in `DATABASE_URL` are refused, because the driver would let them override verification.
- **Trade-offs:** A provider with a private CA needs `DB_SSL_CA`.

### No blanket proxy trust

- **Decision:** `TRUST_PROXY=true` is refused at startup, because clients could then forge their address and avoid rate limits.

### Logs to stdout, without personal data

- **Decision:** The app writes to stdout and the platform keeps the logs. They hold ids only.
- **Alternatives:** Log files per topic, used before.

### Language from the request header

- **Decision:** `Accept-Language` selects the language, which is not stored per user. Sockets may also send `auth.locale` in the handshake. The welcome email uses the language of the request that created the user.
- **Trade-offs:** The client sends the header on every request.

## Related files

- [architecture.md](architecture.md): the resulting structure
- [patterns.md](patterns.md): the patterns that implement these decisions
- [secur.md](secur.md): the access and session rules in full
- [background-work.md](background-work.md): the outbox and jobs in full
