# Audit Backlog

Open findings from the production audit, to be handled in later stages. Stages A, B and C are done on branch `audit/stages-a-b`.

## Found in Stage C

| ID   | Severity | Finding                                                                                                                                                                                                                                                               | Notes                                                                                                                                                                                   |
| ---- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C-01 | Medium   | Role-targeted notifications sent by `super-admin`/`admin` reach nobody. Global senders always get `companyId = null` (the `companyId` in the request body is ignored), and role recipients are matched on `company_id = <recipient company>`.                         | Needs a product decision: let global senders target a company through `companyId`, or define global role broadcasts. The notification cache already supports company-wide invalidation. |
| C-02 | Low      | `GET /notifications` rejects every filter except `status` and the pagination fields, because `PaginationDto` plus the global `forbidNonWhitelisted` refuses unknown query keys. The generic filters documented under "Common Features" do not apply to this endpoint. | Decide which notification filters to support and declare them in `NotificationQueryDto`.                                                                                                |
| C-03 | Low      | Concurrent user creation with the same email returns `500`: the email check runs before the insert, so the unique violation (`23505`) is not mapped.                                                                                                                  | Map the unique violation to the existing `400 Email already exists`.                                                                                                                    |
| D-01 | Low      | `refresh_tokens.user_id` has no foreign key (the store contract uses arbitrary ids), so tokens of deleted users stay until their family expires.                                                                                                                      | Handled in D2: revoke a user's refresh tokens when the user or their company is deleted or deactivated.                                                                                 |
| C-04 | Low      | `notifications.status` is no longer read or written by the API (read state lives in `notification_reads`).                                                                                                                                                            | Contract step: drop the column in a later migration once no client depends on it.                                                                                                       |

## Logged for Stage G

| ID   | Severity | Finding                                                                                                                                                                                        |
| ---- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G-01 | Low      | Running migrations prints the `pg` deprecation "Calling client.query() when the client is already executing a query"; it comes from TypeORM's migration runner and becomes an error in `pg` 9. |

## Carried over from Stage B

| ID   | Severity | Finding                                                                                                                                                                                      |
| ---- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B-13 | Medium   | Personal data (emails, user ids alongside names) in log lines.                                                                                                                               |
| B-14 | Medium   | FCM tokens are deleted after any send failure, not only for invalid tokens (and with a read-modify-write on `fcm_tokens`); the email client has no timeout; development can send real email. |
| B-17 | Medium   | `process.exit` on `unhandledRejection`; no socket.io Redis adapter, so socket events and disconnects only reach clients on the same instance.                                                |
| B-18 | Medium   | Dead code: `CommonModule`/cron utility, `TenantModule`, `SocketAuthGuard`, custom `ValidationPipe`, `DatabaseService`.                                                                       |
| B-L1 | Low      | Missing `ParseUUIDPipe` on `GET /companies/:companyId/users`.                                                                                                                                |
| B-L2 | Low      | Profile `name` allows 32 characters but the column holds 30.                                                                                                                                 |
| B-L3 | Low      | `toRole` values in notifications are not validated against the known roles.                                                                                                                  |
| B-L4 | Low      | bcrypt cost factor is 8.                                                                                                                                                                     |

## Planned stages

- D: architecture, and the move to `@nestjs/authentication` and `@nestjs/authorization`.
- E: events, queues, outbox and retention.
- F: observability (NestJS Observe, after `npx @nestjs/observe link`).
- G: dependencies, Docker and health checks.
- H: tests, docs, memory, Postman and the final report.
