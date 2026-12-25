# Database

This file covers the PostgreSQL schema, relations, indexes, transactions, migrations and the super-admin seed.

The schema is managed by TypeORM migrations in `src/database/migrations`. `synchronize` is off in every environment.

Every date and time column is `timestamptz`, and every connection uses a UTC session.

## Tables

| Table                       | Holds                                                                        | Entity                                                                  |
| --------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `companies`                 | Tenants                                                                      | `src/modules/identity/entities/company.entity.ts`                       |
| `users`                     | Accounts. `company_id` and `job_id` are null for global roles                | `src/modules/identity/entities/user.entity.ts`                          |
| `refresh_tokens`            | Hashed refresh tokens, grouped by sign-in (`family_id`)                      | `src/modules/identity/entities/refresh-token.entity.ts`                 |
| `user_fcm_tokens`           | Push device tokens. The token is the key, so a device belongs to one account | `src/modules/identity/entities/user-fcm-token.entity.ts`                |
| `verification_codes`        | The pending code or verified token, one row per user and purpose             | `src/modules/identity/entities/verification-code.entity.ts`             |
| `verification_requests`     | Recent code requests, used to limit the next one                             | `src/modules/identity/entities/verification-request.entity.ts`          |
| `notifications`             | Notifications                                                                | `src/modules/notifications/entities/notification.entity.ts`             |
| `notification_target_users` | Users a notification names                                                   | `src/modules/notifications/entities/notification-target-user.entity.ts` |
| `notification_target_roles` | Roles a notification names                                                   | `src/modules/notifications/entities/notification-target-role.entity.ts` |
| `notification_reads`        | Who read which notification                                                  | `src/modules/notifications/entities/notification-read.entity.ts`        |
| `locks`                     | Locks of the scheduled jobs                                                  | `src/shared/locks/entities/lock.entity.ts`                              |
| `nest_outbox.*`             | Outbox messages, inbox and dead letters, in their own schema                 | Managed by `@nestjs/outbox`                                             |

## Relations

```mermaid
erDiagram
    companies ||--o{ users : "company_id"
    companies ||--o{ notifications : "company_id"
    users ||--o{ notifications : "from_user_id"
    users ||--o{ user_fcm_tokens : "user_id"
    users ||--o{ verification_codes : "user_id"
    users ||--o{ verification_requests : "user_id"
    notifications ||--o{ notification_target_users : "notification_id"
    notifications ||--o{ notification_target_roles : "notification_id"
    notifications ||--o{ notification_reads : "notification_id"
    users ||--o{ notification_target_users : "user_id"
    users ||--o{ notification_reads : "user_id"
```

| Reference                                                          | When the parent is deleted                                           |
| ------------------------------------------------------------------ | -------------------------------------------------------------------- |
| `users.company_id`, `notifications.company_id`                     | Refused by the database. Deleting a company removes these rows first |
| `notifications.from_user_id`, `companies.created_by`, `updated_by` | Set to null                                                          |
| Device tokens, codes, code requests, targets and read state        | Deleted too                                                          |
| `refresh_tokens.user_id`                                           | No foreign key. Deleting a company removes its users' tokens         |

## Unique rules and indexes

| Rule or index                                                                | Purpose                                      |
| ---------------------------------------------------------------------------- | -------------------------------------------- |
| Unique `companies.name`, `email`, `commercial_register_number`, `tax_number` | No duplicate companies                       |
| Unique `users.email`, and `users_email_lower_idx` on `lower(email)`          | One account per address, whatever the casing |
| Unique `users (company_id, job_id)`                                          | One job id per company                       |
| `users_single_super_admin_idx`, a partial unique index on `role`             | Only one `super-admin`                       |
| `notifications_created_at_idx`                                               | The daily retention job                      |
| `verification_requests (user_id, purpose, requested_at)`                     | Code request limits                          |
| `refresh_tokens` on `family_id`, `user_id` and `family_expires_at`           | Revoking and cleaning up sessions            |
| Foreign key columns                                                          | Lookups by company, user and sender          |

## Transactions

| Operation                                     | What happens together                                                                                             | File                                                                |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Create a user                                 | Lock the company, take the next `jobId`, insert the user, queue the welcome email                                 | `src/modules/identity/users/repository/users.repository.ts`         |
| Move between roles                            | Change the role, company and `jobId`                                                                              | The same file                                                       |
| Delete a company                              | Lock its users, delete their refresh tokens, its notifications and users, then the company                        | `src/modules/identity/companies/repository/companies.repository.ts` |
| Create a notification                         | Insert it with its targets, and queue delivery when it is sent                                                    | `src/modules/notifications/repository/notifications.repository.ts`  |
| Request a code                                | Lock the user, check the limits, record the request, queue the email                                              | `src/modules/identity/verification/verification.service.ts`         |
| Reset or change a password                    | Save the hash, end every session, remove the push devices and delete pending codes. A reset also spends its token | `src/modules/identity/password/password.service.ts`                 |
| Log out, deactivate a user, suspend a company | Raise `session_version` and revoke the refresh tokens. The first two also remove the push devices                 | `src/modules/identity/auth/end-sessions.ts` and its callers         |
| Change an email                               | Spend the token, update the email, delete pending codes, queue the notice                                         | `src/modules/identity/profile/profile.service.ts`                   |

## Migration commands

```bash
npm run migration:show                                        # list applied and pending migrations
npm run migration:run                                         # apply pending migrations
npm run migration:revert                                      # revert the last migration
npm run migration:generate -- src/database/migrations/<Name>  # generate from entity changes
npm run migration:run:prod                                    # apply from an existing build, without reading .env
```

The CLI uses the same connection settings as the app (`DATABASE_URL` or `DB_*`, from the environment or `.env`). Check which database they point at before running a command.

To add a migration:

1. Change the entity and run `migration:generate`.
2. Read the generated SQL.
3. Add the class to `src/database/migrations/index.ts`.

Run migrations as a release step before starting the new version. When only one instance starts at a time, `DB_MIGRATIONS_RUN=true` applies them at startup instead.

## Migration history

| Migration                       | What it does                                                                                                                                                                                                                                                    |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `InitialSchema`                 | Creates companies, users and notifications. On a database where these tables already exist, it only records itself                                                                                                                                              |
| `NotificationReads`             | Adds `notification_reads`, filled from the earlier shared read status for direct recipients                                                                                                                                                                     |
| `CompanySuspensionGate`         | Re-enables users deactivated only because their company was suspended. They stay blocked until the company is active                                                                                                                                            |
| `RefreshTokens`                 | Adds `refresh_tokens`                                                                                                                                                                                                                                           |
| `OutboxSchema`                  | Creates the `nest_outbox` schema with the SQL of `@nestjs/outbox` (schema version 1)                                                                                                                                                                            |
| `LocksAndNotificationRetention` | Adds `locks`, its sequence, and the index on `notifications.created_at`                                                                                                                                                                                         |
| `NormalizedTables`              | Moves device tokens, notification targets and reset codes from columns into their own tables, copying the data. A device token held by several accounts goes to the one updated last, and targets that no longer exist are dropped. `down` copies the data back |
| `ForeignKeysAndUniqueIndexes`   | Adds foreign keys, first setting references to missing rows to null, and the single `super-admin` index. It stops while more than one `super-admin` exists: change the role of the others first                                                                 |
| `VerificationCodes`             | Replaces the reset-code tables with `verification_codes` and `verification_requests`, keeping the request history. Pending codes are not carried over, so a user in the middle of a reset asks for a new one. `down` restores the old tables without codes      |
| `NormalizeUserEmails`           | Trims and lowercases account emails and adds `users_email_lower_idx`. `down` drops only the index; the original casing is not kept                                                                                                                              |
| `SessionVersion`                | Adds `users.session_version`, starting at 0. Tokens issued before it count as version 0, so nobody is signed out                                                                                                                                                |
| `TimestampsWithTimeZone`        | Turns the date and time columns of `companies`, `users` and `notifications` into `timestamptz`, reading the stored values as UTC. `down` converts them back in UTC                                                                                              |

`NormalizeUserEmails` stops, and changes nothing, when accounts have emails that differ only in case or spaces. It lists their ids, and they must be resolved by hand. Check an existing database first with this read-only query:

```sql
SELECT lower(btrim(email)) AS normalized, array_agg(id ORDER BY created_at) AS ids, count(*)
FROM users WHERE email IS NOT NULL GROUP BY 1 HAVING count(*) > 1;
```

`TimestampsWithTimeZone` rewrites these three tables and locks them while it runs, so apply it in a quiet period when they are large.

## Upgrading `@nestjs/outbox`

The app refuses to start while the `nest_outbox` schema is behind the installed package. After upgrading it, add a migration with the statements from `PostgresOutboxStore.migrationSql({ from: <current version> })`. `npx @nestjs/outbox sql` prints them.

## Seeding the super admin

`npm run seed` builds, loads `.env` and creates the `super-admin`. `npm run seed:prod` does the same from `dist`, without reading `.env`. Run the migrations first.

It reads `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD` and `SUPER_ADMIN_NAME` (default `Super Admin`). The password follows the [password rule](secur.md#passwords).

- When a `super-admin` exists, the seed changes nothing and succeeds, so it is safe on every release. Change that account's password through the API.
- When the `super-admin` was deactivated in the database, a plain run reports it and leaves it. `npm run seed -- --reactivate` (or `node dist/seed.js --reactivate`) reactivates it, keeps its password and revokes its earlier sign-ins.
- It stops with an error when the email belongs to another user, or when the database is unreachable.
- It starts only the database connection: no HTTP server, outbox relay, jobs or telemetry.

## Related files

- [architecture.md](architecture.md): the layers that use these tables
- [background-work.md](background-work.md): the outbox and scheduled jobs
- [deployment.md](deployment.md): database TLS and release steps
- [decisions.md](decisions.md): data decisions
