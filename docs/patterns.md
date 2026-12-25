# Design patterns

This file covers the design patterns used in the code, where they are, and what each one is for.

| Pattern                  | Where                                                                                                       | Purpose                                                                                         |
| ------------------------ | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Repository               | `src/shared/database/base.repository.ts` and the `repository/` folders                                      | Keeps queries, pagination and company scope out of services                                     |
| Query builder wrapper    | `src/common/utils/api-features.util.ts`                                                                     | One implementation of paging, sorting, filtering and search, limited to the entity's own fields |
| Policy                   | The `policies/` folders, `src/shared/outbox/dead-letter.policy.ts`                                          | Permission rules in one testable class, used by routes and services                             |
| Transactional outbox     | `src/shared/outbox`, the `consumers/` folders                                                               | A message is saved in the same transaction as the change that causes it                         |
| Strategy (abstract port) | `src/shared/push/push-sender.ts` with `fcm-push-sender.ts`                                                  | Features do not depend on Firebase, and tests use a fake client                                 |
| Strategy (configuration) | `src/shared/email/email.module.ts`                                                                          | `MAIL_TRANSPORT` selects the SMTP or the log transport                                          |
| Adapter                  | `src/shared/locks/typeorm-lock.store.ts`, `src/modules/identity/auth/stores/typeorm-refresh-token.store.ts` | Connects the store interfaces of Nest packages to our PostgreSQL tables                         |
| Fallback                 | `src/shared/cache/redis-throttler.storage.ts`                                                               | Rate limits still hold per instance while Redis is down                                         |
| Versioned cache keys     | `src/modules/notifications/cache/notification.cache.ts`                                                     | Changing a version value invalidates all lists of a user or company at once                     |
| Interceptor              | `src/common/interceptors/transform.interceptor.ts`                                                          | Gives every response the same envelope                                                          |
| Exception filter         | `src/common/filters/http-exception.filter.ts`, `src/shared/socket/socket-exception.filter.ts`               | Gives every error the same shape, translated and logged once                                    |
| Response DTO             | The `dto/*-response.dto.ts` files                                                                           | Only fields marked `@Expose()` leave the API                                                    |
| Pessimistic lock         | `src/modules/identity/users/repository/users.repository.ts`                                                 | Two users created at once in a company cannot get the same `jobId`                              |

## How to add a list endpoint

1. Extend `BaseRepository` and call `paginateWithFiltersAndDto` with the response DTO and the fields that `keyword` searches.
2. Add the company condition to the query builder before paginating, when the data belongs to a tenant.

## How to add an outbox message

1. Define the topic, a payload of ids, and a consumer with `@OnOutboxMessage(topic, { consumer })`.
2. Call `outbox.add(manager, message)` inside the transaction, and `outbox.notify()` after it commits.
3. Load the record again in the consumer, and register the consumer in exactly one module.

## Related files

- [architecture.md](architecture.md): where these fit in the structure
- [decisions.md](decisions.md): why the main ones were chosen
- [background-work.md](background-work.md): the outbox in detail
