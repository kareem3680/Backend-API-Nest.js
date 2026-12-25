# Security

This file covers roles, tenant isolation, sessions, passwords, one-time codes, rate limits, input validation and secrets.

## Roles

| Role          | Scope   | Companies | Users                                                | Notifications                     |
| ------------- | ------- | --------- | ---------------------------------------------------- | --------------------------------- |
| `super-admin` | Global  | Full      | Full, including `admin` accounts                     | Send, and read those sent to them |
| `admin`       | Global  | None      | View all accounts; create and manage `user` accounts | Send, and read those sent to them |
| `user`        | Company | None      | None                                                 | Read those sent to them           |

- Global roles have no `companyId` and are not limited to one company.
- Only one `super-admin` can exist. A partial unique index in the database enforces it.
- Only the `super-admin` creates admins, grants the `admin` role, or changes, activates and deactivates `admin` accounts.
- Nobody can change their own account through `/admin-dashboard`.
- There is no self-registration. A global role creates users, and the [seed](database.md#seeding-the-super-admin) creates the `super-admin`.

## Authorization

Permissions use `@nestjs/authorization`. A route or socket handler that declares no permission is denied.

| Policy                 | File                                                            | Rule                                                                   |
| ---------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `CompanyPolicy`        | `src/modules/identity/companies/policies/company.policy.ts`     | `/companies/*` is for `super-admin`                                    |
| `UserManagementPolicy` | `src/modules/identity/users/policies/user-management.policy.ts` | `/admin-dashboard/*` is for global roles, with the account rules above |
| `NotificationPolicy`   | `src/modules/notifications/policies/notification.policy.ts`     | Sending needs a global role; reading needs a global role or a company  |
| `DeadLetterPolicy`     | `src/shared/outbox/dead-letter.policy.ts`                       | `/outbox/dead-letters/*` is for `super-admin`                          |

Own-account routes (`/profile/me`, `/update-password`, `/auth/log-out`) and the `ping` socket message use `@Can.Anyone()`: any signed-in user, acting only on their own account. The `notificationRead` socket message follows `NotificationPolicy`, like its route. Public routes use `@Public()`.

A request without valid credentials gets `401`. A signed-in user without the permission gets `403`.

## Tenant isolation

- The company context comes from the user's database record, loaded on every request. It never comes from the client.
- A `user` is always limited to their own company.
- Global roles send `companyId` only when an operation needs a target company: creating a `user`, moving an `admin` to the `user` role, or sending a notification to a role.
- A notification reaches a user when it names them, or when it names their role inside their own company. Recipients are resolved again at delivery time, within the notification's company.
- Cache keys include the user, role and company (`src/modules/notifications/cache/notification.cache.ts`).

### Suspended companies and deactivated users

- Deactivating a company blocks log-in, token refresh, API calls and sockets for all its users. Their own `active` flag does not change, so reactivating the company restores only the users who are individually active. No user can be added to a suspended company.
- Deactivating a user ends their sessions and sockets, and removes their push device tokens.
- Changing a user's role disconnects their sockets, so they join the right rooms when they reconnect.

## Sessions and tokens

Authentication uses `@nestjs/authentication` (`src/modules/identity/auth`).

- Log-in returns a JWT `accessToken` (`JWT_ACCESS_EXPIRE`, 15 minutes by default) and an opaque `refreshToken` (`JWT_REFRESH_EXPIRE`, 30 days by default).
- API calls and sockets accept only access tokens. `/auth/refresh` accepts only refresh tokens.
- Every request loads the user. A deactivated user, a member of a suspended company, or a token of an ended session is refused at once.
- Tokens carry the sign-in time in milliseconds (`signed_in_at_ms`), so a sign-in made just before a password change, in the same second, is refused too.
- Tokens also carry the password version the log-in verified (`password_version`, read with the password hash). A log-in that checked the old password while it was being changed or reset gets tokens that access, refresh and sockets refuse. A log-in with the new password works.
- Tokens also carry the user's session version (`session_version`). Ending a user's sessions raises the version in the same transaction that revokes the refresh tokens (`src/modules/identity/auth/end-sessions.ts`), so every earlier token and socket is refused from that moment.
- Each refresh token works once, and refreshing returns a new one. Using a spent token again is treated as theft and ends that sign-in.
- Each log-in is its own session, so a user can be signed in on several devices.
- Refresh tokens are stored as SHA-256 hashes in `refresh_tokens`.

| Event                       | Refresh tokens              | Access tokens already issued             | Sockets |
| --------------------------- | --------------------------- | ---------------------------------------- | ------- |
| Log-out                     | All revoked, on all devices | Refused at once                          | Closed  |
| Password change or reset    | All revoked                 | Refused at once                          | Closed  |
| User or company deactivated | All revoked                 | Refused at once, also after reactivation | Closed  |
| Email change                | Kept                        | Kept                                     | Kept    |

### Push devices

A client registers its device token with `fcmToken` at log-in, or later with `PUT /profile/me/push-device`. The token moves to the account registering it, so push notifications follow the current user of the device.

Log-out, a password change or reset, and deactivation remove the user's device tokens in the same transaction. A device is stored only while its session is still valid, so a request in progress cannot add one back afterwards. An email change keeps the devices.

### Sockets

A socket is authenticated when it connects and again on every message. A handshake whose `Origin` is not in `ALLOWED_ORIGINS` is refused, over polling and WebSocket. Clients that send no `Origin`, such as native mobile apps, need only a valid token. See [Socket.io](api.md#socketio) for the client side.

## Passwords

- New passwords need 8 to 128 characters with at least one letter and one number (`src/common/utils/password-policy.util.ts`).
- Passwords are hashed with scrypt through `PasswordHasher`. A hash made with weaker scrypt parameters is replaced at the next successful log-in. An account whose stored hash is not scrypt has to reset its password.
- The `User` entity refuses to save a password that is not hashed.
- Log-in takes the same time whether or not the email exists.

### Password guessing

Wrong passwords are counted over 15 minutes (`src/modules/identity/auth/password-attempts.service.ts`). After 10, further attempts answer `429` with `Retry-After` for 15 minutes, without checking the password.

| Password checked by                                             | Counted per                                                 |
| --------------------------------------------------------------- | ----------------------------------------------------------- |
| `POST /auth/log-in`                                             | Email and client address, whether or not the account exists |
| `PATCH /update-password` and `POST /profile/me/send-email-code` | User, for both routes together                              |

- Each attempt is counted before the password is checked, so parallel guesses cannot pass the limit. A correct password clears the count.
- A stranger who guesses is stopped without locking the owner out, because the owner signs in from another address.
- Counters live in Redis, under a hash of the email and address. While Redis is down, each instance counts in its own memory.

## Account emails

Account emails are trimmed and lowercased everywhere, stored that way, and unique on `lower(email)`. Company emails are contact details and keep their casing.

## One-time codes and tokens

Password reset and email change share `src/modules/identity/verification`. The client steps are in [api.md](api.md#password-reset).

**Requesting a code**

- One request every 2 minutes and 5 per hour, for each user and purpose.
- Password reset always gives the same answer whether or not the email is registered. A code is sent only to accounts that can sign in.
- The four `/forget-password` routes take at least 500 ms for every outcome: registered or unknown address, blocked account, wrong code or token, invalid body, failure or success. A per-address `429` from the rate limiter answers at once, since it does not depend on the account. So does a body refused before it reaches the route: malformed JSON or a NUL character. A request that takes longer logs a warning with the route and duration only.
- `send-reset-code` and `resend-reset-code` store the request and its email before the answer.
- Email change needs the current password, and the code goes to the new address to prove ownership.
- The code is generated when the email is sent. If sending is retried, a new code replaces the old one. A request not sent within 10 minutes is dropped. The address and account status are read after the code is issued, so the email goes to the current address and never to a blocked account.

**The code**

- 6 digits, valid 10 minutes, usable once, and cancelled after 5 wrong attempts.
- Only an HMAC-SHA-256 of the user id, purpose and code is stored, keyed with `OTP_HMAC_SECRET`. A leaked table cannot be brute-forced offline, and a code never matches another user or purpose.
- Attempts are counted in Redis before the code is compared. Without Redis no code is checked and the API answers `500`, so the attempt limit always holds.

**The verification token**

- A correct code returns a random 32-byte token, valid 10 minutes, usable once, and bound to the user and purpose. Only its hash is stored.
- `reset-password` checks the token before hashing the new password, then spends it inside the transaction. That transaction locks the company and the account and checks both again, so a reset fails if the company was suspended or the account deactivated before it commits.
- Spending the token deletes its row inside the same transaction as the change, so two concurrent uses cannot both succeed.
- A new password-reset request replaces the pending code but keeps a token already verified, because anyone who knows an address can make that request. A new email-change request replaces both.
- A password change, password reset or email change deletes every pending code and token of the user.

After an email change, a notice goes to the old address.

Changing `OTP_HMAC_SECRET` cancels the codes pending at that moment, not the verified tokens.

## Rate limits

HTTP routes are limited per client address and per route with `@nestjs/throttler`.

| Routes                                                                        | Limit                                                                                 |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Default                                                                       | `THROTTLE_LIMIT` requests per `THROTTLE_TTL` milliseconds (100 per minute by default) |
| `POST /auth/log-in`                                                           | 10 per minute                                                                         |
| Each `/forget-password/*` route                                               | 5 per minute                                                                          |
| `PUT /profile/me/push-device`                                                 | 10 per minute                                                                         |
| `send-email-code`, `verify-email-code` and `change-email` under `/profile/me` | 5 per minute                                                                          |
| `/health`, `/ready`                                                           | None                                                                                  |

- Over the limit, the API answers `429` with a `Retry-After` header in seconds, and the client stays blocked for the rest of the window.
- Counters live in Redis and are shared by all instances. While Redis is down, each instance counts in its own memory.
- The client address depends on `TRUST_PROXY`. See [Reverse proxy](deployment.md#reverse-proxy).
- Every incoming socket event counts toward a limit per connection, set by the `SOCKET_RATE_LIMIT_*` variables (20 per minute by default). Events over it are dropped with a `socketError`.

## Input validation

- Request bodies are validated with `class-validator` DTOs. Unknown fields are rejected with `400`.
- Record ids in paths must be UUIDs.
- Malformed JSON answers `400`. No part of the body reaches the answer or the logs, whatever the parser reports.
- List queries accept only the entity's own fields. Secret fields such as `password` are rejected.
- A NUL character anywhere in the path, query or body answers `400`, before the request reaches its route (`src/common/middleware/reject-nul.middleware.ts`). PostgreSQL cannot store one.
- Unique constraint violations answer `400`, also when two requests race.

## HTTP protection

`src/app.setup.ts` enables `helmet` security headers and CORS with credentials for the origins in `ALLOWED_ORIGINS`. Socket.io uses the same list. The app refuses to start when the list contains `*`, and when it is unset outside `NODE_ENV=development` or `test`, so a server never falls back to the localhost defaults.

## Secrets and personal data

- `JWT_SECRET` and `OTP_HMAC_SECRET` are required, at least 32 bytes each, and must differ. The app refuses to start otherwise, and also when either one is an example value published in this repository. Generate each with `openssl rand -base64 32`.
- `.env.example` and `compose.yaml` contain no usable password or secret. With `NODE_ENV=production` the seed refuses an admin password published as an example in this repository.
- A failed environment check names the variable, never its value.
- Logs carry ids only: no emails, request bodies, IP addresses, user agents, tokens, codes or query strings. The `log` mail transport, which prints recipients, is refused in production.
- Error responses hide internal messages and stack traces unless `NODE_ENV=development`.
- The Docker image contains no `.env`.
- Dependencies run no install scripts unless allowed. `allowScripts` in `package.json` denies those of `protobufjs` (a version warning) and `@firebase/util` (browser-SDK defaults), which the server does not need. `npm install-scripts ls` lists any new package that asks to run one.

## Related files

- [api.md](api.md): requests, responses and error codes
- [decisions.md](decisions.md): why these choices were made
- [deployment.md](deployment.md): environment rules, TLS and proxies
- [testing.md](testing.md): the tests that guard permissions and isolation
