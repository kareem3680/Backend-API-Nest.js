# API guide

This file covers the response format, errors, list queries and languages, with request and response examples for each resource and the Socket.io events.

The [endpoint reference](../README.md#endpoint-reference) lists every route and who can call it. Paths below leave out the `/api/v1` prefix.

## Response format

A successful response has `status: "success"` and the result in `data`:

```json
{ "status": "success", "data": { "count": 1 } }
```

Actions that return no record answer with a `message`. The password and verification routes put their tokens next to it:

```json
{ "status": "success", "message": "Company deactivated successfully" }
```

`POST` routes answer `201`, except the dead-letter requeue, which answers `200`. All other successful requests answer `200`.

Send the access token as `Authorization: Bearer <accessToken>`.

## Dates and time zones

Every date and time in a response is ISO 8601 in UTC and ends in `Z`. Clients convert it to the user's local time for display.

In requests, a date and time may carry an offset (`2026-12-24T17:15:09+02:00`); without one it is read as UTC. A date without a time is the whole UTC day. To filter by a local day, send its start and end with the offset.

## Errors

```json
{
  "status": "fail",
  "message": "Company ID is required for global roles",
  "path": "/api/v1/admin-dashboard",
  "timestamp": "2026-12-24T17:15:09.325Z"
}
```

`status` is `fail` for `4xx` and `error` for `5xx`. Several validation errors are joined in one `message`, separated by commas.

| Code  | Meaning                                                                                                                   |
| ----- | ------------------------------------------------------------------------------------------------------------------------- |
| `400` | Invalid input, unknown field, value already in use, or an action that does not fit the record's state                     |
| `401` | Missing, invalid or expired token; ended session; wrong credentials; wrong code; deactivated account or suspended company |
| `403` | Signed in, but without the permission                                                                                     |
| `404` | Record or route not found                                                                                                 |
| `413` | The body is over 100 KB, or a form has more than 1000 fields                                                              |
| `415` | The body's charset or content encoding is not supported                                                                   |
| `429` | Too many requests or wrong passwords. A [limit](secur.md#rate-limits) adds a `Retry-After` header in seconds              |
| `500` | Unexpected error. The message is generic outside development                                                              |

A body that cannot be read, such as malformed JSON, answers `400` with `Bad Request`. The answer never quotes the body.

## Languages

Messages are in English (`en`, the default) or Arabic (`ar`), chosen by the `Accept-Language` header. Regional tags match their language (`ar-EG` gets `ar`), q-values are honoured, and any other language gets English. Responses carry `Content-Language` and `Vary: Accept-Language`.

Socket.io messages use the same languages. The language comes from the handshake's `auth.locale`, then its `Accept-Language` header, then English. A missing, unsupported or non-string value moves on to the next source.

## List queries

Lists return a page of records:

```json
{
  "status": "success",
  "data": {
    "results": 2,
    "data": [
      {
        "id": "1a954a5d-d846-4e13-bd7c-a33643a32c87",
        "name": "Platform Admin"
      },
      { "id": "58bd857c-4926-449c-85f3-4cbd78d87fd5", "name": "Company User" }
    ],
    "pagination": {
      "currentPage": 1,
      "limit": 2,
      "totalDocs": 3,
      "totalPages": 2,
      "next": 2
    }
  }
}
```

`next` and `prev` appear only when that page exists.

| Feature    | Example                                            | Notes                                                                                                               |
| ---------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Pages      | `?page=1&limit=10`                                 | `page` from 1, `limit` from 1 to 100. Default 10 records                                                            |
| Sorting    | `?sort=-createdAt,name`                            | `-` sorts descending. Newest first by default. Ties are ordered by `id`                                             |
| Fields     | `?fields=name,phone`                               | `id` is always included                                                                                             |
| Search     | `?keyword=john`                                    | Companies and users: name and email. Notifications: title and message. The text is matched literally, ignoring case |
| Date range | `?from=2026-01-01&to=2026-12-31`                   | On the creation date, both days included, in UTC. `from` not after `to`                                             |
| Filter     | `?active=true`                                     | Exact match on a field                                                                                              |
| Operators  | `?filters[jobId][gte]=120&filters[jobId][lte]=200` | `gte`, `gt`, `lte`, `lt`, `eq`, `ne`, `in`, `nin`                                                                   |
| Lists      | `?filters[role][in]=user,admin`                    | `in` and `nin` take 1 to 50 values separated by commas                                                              |

- Field names can be camelCase or snake_case. Unknown and secret fields answer `400`, and so does a filter key not written exactly as `filters[field][operator]`.
- Each value must match its field: a UUID, one of the allowed values, `true` or `false`, a whole number in range, a number or a date. Anything else, an empty value included, answers `400`.
- A date without a time covers the whole UTC day: `to=2026-12-31` includes all of 31 December, and `gt` starts the day after. Dates must be ISO 8601.
- A `page` or `limit` that is not a whole number in its range answers `400`.
- An invalid or empty `from` or `to`, a `from` after `to`, or `sort`, `fields` or `keyword` sent twice answers `400`.
- An unknown operator answers `400` with the supported ones. So does an operator sent twice for the same field, and an `in` or `nin` list that is empty, has an empty item or holds more than 50 values.
- `GET /companies`, `GET /companies/{id}/users` and `GET /admin-dashboard` support everything above.
- `GET /notifications` supports pages, sorting, fields, search and date range, plus `status`, `module` and `importance`. Other keys answer `400`.

## Log-in and tokens

`POST /auth/log-in`. `fcmToken` is optional and registers the device for push (1 to 2048 bytes).

```json
{
  "email": "admin@example.com",
  "password": "Password000",
  "fcmToken": "device-token"
}
```

```json
{
  "status": "success",
  "data": {
    "user": {
      "id": "58bd857c-4926-449c-85f3-4cbd78d87fd5",
      "name": "Company User",
      "email": "user@acme.example",
      "profileImage": null,
      "active": true,
      "phone": "+11234567891",
      "role": "user",
      "companyId": "345d4436-adc7-40b1-8f6a-f29ae60005a9",
      "hireDate": "2026-12-24T15:15:10.098Z",
      "position": "Accountant",
      "jobId": 1,
      "createdAt": "2026-12-24T15:15:10.098Z",
      "updatedAt": "2026-12-24T15:15:10.098Z"
    },
    "accessToken": "<jwt>",
    "refreshToken": "<opaque token>"
  }
}
```

`POST /auth/refresh` takes `{ "refreshToken" }`. Keep the new `refreshToken`: each one works once. `expiresIn` is the access token's lifetime in seconds.

```json
{
  "status": "success",
  "data": {
    "accessToken": "<jwt>",
    "refreshToken": "<opaque token>",
    "expiresIn": 900
  }
}
```

After 10 wrong passwords in 15 minutes, log-in answers `429` with `Retry-After`, even for the right password. See [Password guessing](secur.md#password-guessing).

`POST /auth/log-out` takes no body and signs the user out on all devices. Every access and refresh token stops working at once. [Sessions and tokens](secur.md#sessions-and-tokens) has the full rules.

## Password reset

1. `POST /forget-password/send-reset-code` with `{ "email" }`. The answer is the same for registered and unknown addresses. `resend-reset-code` takes the same body and sends a new code only while a request is pending.
2. `POST /forget-password/verify-reset-code`:

   ```json
   { "email": "user@example.com", "resetCode": "123456" }
   ```

   ```json
   {
     "status": "success",
     "message": "Reset code verified successfully",
     "verificationToken": "<43 characters>"
   }
   ```

   A wrong, used or expired code answers `401`.

3. `PUT /forget-password/reset-password`, within 10 minutes:

   ```json
   {
     "email": "user@example.com",
     "verificationToken": "<43 characters>",
     "newPassword": "NewPassword1",
     "confirmNewPassword": "NewPassword1"
   }
   ```

   ```json
   {
     "status": "success",
     "message": "Password has been reset successfully",
     "accessToken": "<jwt>",
     "refreshToken": "<opaque token>"
   }
   ```

   A wrong, used or expired token answers `400`.

Limits and expiry rules are in [One-time codes and tokens](secur.md#one-time-codes-and-tokens).

## Profile

`GET /profile/me` returns the signed-in user. `PATCH /profile/me` accepts `name` (3 to 30 characters), `phone` and `profileImage`, and returns the updated profile.

- A field left out stays unchanged.
- `null` clears `phone` or `profileImage`. The name cannot be cleared.
- An empty or blank value, or one that is not text, answers `400`. So does `email`.

### Register a push device

`PUT /profile/me/push-device` adds the device to the signed-in account:

```json
{ "fcmToken": "device-token" }
```

```json
{ "status": "success", "message": "Push device registered successfully" }
```

Send it after a password change or reset, which removes the user's devices, and whenever Firebase renews the token. A session that has ended answers `401`.

### Change password

`PATCH /update-password`:

```json
{
  "currentPassword": "Password1",
  "newPassword": "Password2",
  "newPasswordConfirm": "Password2"
}
```

```json
{
  "status": "success",
  "message": "Password updated successfully",
  "data": {
    "id": "58bd857c-4926-449c-85f3-4cbd78d87fd5",
    "name": "Company User",
    "email": "user@acme.example",
    "role": "user"
  },
  "accessToken": "<jwt>",
  "refreshToken": "<opaque token>"
}
```

A wrong current password answers `401`, and `429` with `Retry-After` after 10 of them in 15 minutes. Every earlier session ends and the push devices are removed, so use the returned tokens and register the device again.

### Change email

1. `POST /profile/me/send-email-code` with `{ "newEmail", "currentPassword" }`. The code goes to the new address. A wrong password answers `401`, the current email or one already in use answers `400`, and too many requests answer `429`.
2. `POST /profile/me/verify-email-code` with `{ "code": "123456" }`. It returns a `verificationToken`. A wrong code answers `401`.
3. `PUT /profile/me/change-email` with `{ "verificationToken" }`. It returns the updated profile. Existing sessions stay signed in.

## Companies

`POST /companies`:

```json
{
  "name": "Acme Trading",
  "nameAr": "أكمي للتجارة",
  "nameEn": "Acme Trading",
  "email": "info@acme.example",
  "phone": "+11234567890",
  "whatsapp": "+11234567890",
  "commercialRegisterNumber": "1010234567",
  "country": "Egypt",
  "politicalManager": "Sam Lee",
  "activityType": "Marketing",
  "legalData": "License number 98765",
  "taxNumber": "123456789",
  "legalEntityName": "Acme LLC",
  "city": "Cairo",
  "legalState": "active"
}
```

- `activityType`, `legalData` and `legalState` are optional.
- `legalState` is one of `active` (the default), `suspended`, `Expired`, `under-establishment` or `under-liquidation`, written exactly like this.
- `name`, `email`, `commercialRegisterNumber` and `taxNumber` are unique. A value already in use answers `400`.

The response adds these fields to the ones sent:

```json
{
  "id": "345d4436-adc7-40b1-8f6a-f29ae60005a9",
  "companyImage": null,
  "active": true,
  "createdBy": "7bd9e957-0cb3-495f-93c3-b300ecf2a967",
  "updatedBy": null,
  "createdAt": "2026-12-24T15:15:09.266Z",
  "updatedAt": "2026-12-24T15:15:09.266Z"
}
```

`PATCH /companies/{companyId}` accepts any of these fields, plus `companyImage`.

`PATCH /companies/deactivate/{companyId}` sets `active` to `false`, and `activate` sets it to `true`. Neither changes `legalState`. Repeating either answers `400`. The effect on users is in [Suspended companies](secur.md#suspended-companies-and-deactivated-users).

`DELETE /companies/{companyId}` permanently deletes the company with its users and notifications.

## Users

`POST /admin-dashboard` creates a user:

```json
{
  "name": "Company User",
  "email": "user@acme.example",
  "phone": "+11234567891",
  "password": "Password1",
  "passwordConfirmation": "Password1",
  "position": "Accountant",
  "role": "user",
  "companyId": "345d4436-adc7-40b1-8f6a-f29ae60005a9"
}
```

- `role` is `user` or `admin`. Only the `super-admin` can create an `admin`.
- `companyId` is required for a `user` and ignored for an `admin`, which is a global role.
- `name` has 3 to 30 characters. `phone`, `position` and `profileImage` are optional.
- The user gets the company's next `jobId`. An `admin` has no `jobId`.

The response `data` has the same shape as `user` in the [log-in response](#log-in-and-tokens).

### Change a role

`PATCH /admin-dashboard/{userId}` changes the role:

```json
{
  "role": "user",
  "companyId": "345d4436-adc7-40b1-8f6a-f29ae60005a9",
  "position": "Accountant"
}
```

| Change            | `companyId`                    | Result                                                  |
| ----------------- | ------------------------------ | ------------------------------------------------------- |
| `admin` to `user` | Required, of an active company | The account joins the company and gets its next `jobId` |
| `user` to `admin` | Must be left out               | The account leaves its company and `jobId`              |

`position` is optional. Sending `companyId` for any other change, or leaving it out when it is needed, answers `400`.

## Notifications

`POST /notifications` saves a notification. `POST /notifications/send` takes the same body, saves it, and delivers it in the background.

To a role inside a company:

```json
{
  "title": "Maintenance",
  "message": "Tonight at 22:00 UTC",
  "module": "system",
  "importance": "low",
  "toRole": ["user"],
  "companyId": "345d4436-adc7-40b1-8f6a-f29ae60005a9"
}
```

To named users:

```json
{
  "title": "Welcome",
  "message": "Hello",
  "toUser": ["58bd857c-4926-449c-85f3-4cbd78d87fd5"]
}
```

- `title` has at most 100 characters and `message` at most 500. `refId` is an optional reference of your own.
- `importance` is `low` (the default), `medium` or `high`. `module` defaults to `system`.
- `toRole` needs `companyId`. Without it the request answers `400`, and an unknown company answers `404`.
- Ids in `toUser` that do not exist are left out. With a `companyId`, so are users of other companies. The response lists the users kept.

Response `data`:

```json
{
  "id": "8ef674fa-8761-4ecd-9dec-fcb5797a94aa",
  "title": "Maintenance",
  "refId": null,
  "message": "Tonight at 22:00 UTC",
  "module": "system",
  "importance": "low",
  "fromUserId": "1a954a5d-d846-4e13-bd7c-a33643a32c87",
  "toRole": ["user"],
  "toUser": [],
  "status": "unread",
  "companyId": "345d4436-adc7-40b1-8f6a-f29ae60005a9",
  "createdAt": "2026-12-24T15:15:12.792Z",
  "updatedAt": "2026-12-24T15:15:12.792Z"
}
```

### Reading

- `GET /notifications` lists the caller's own notifications: those naming them, and those sent to their role in their company. Filter with `?status=unread`, `?status=read`, `?module=` or `?importance=`.
- `status` is the caller's own. When one user reads a notification, it stays unread for the others.
- `GET /notifications/unread/count` returns `{ "count": 1 }`.
- `PATCH /notifications/mark/{notificationId}` returns the notification. `PATCH /notifications/mark-all` returns `{ "modifiedCount": 3 }`.

How delivery works is in [Notification delivery](background-work.md#notification-delivery).

## Dead letters

`GET /outbox/dead-letters?topic=user.created&page=1&limit=10` returns an array, newest first, without a `pagination` object. `page` and `limit` follow the same rules as in [List queries](#list-queries).

`GET /outbox/dead-letters/{id}` returns one:

```json
{
  "id": "<message id>",
  "topic": "user.created",
  "payload": { "userId": "58bd857c-4926-449c-85f3-4cbd78d87fd5" },
  "headers": {},
  "key": null,
  "createdAt": "2026-12-24T17:15:12.603Z",
  "attempts": 20,
  "lastError": "Email not sent: MailError",
  "history": [
    { "attempt": 1, "at": "2026-12-24T17:15:13.120Z", "error": "MailError" }
  ],
  "reason": "exhausted",
  "failedAt": "2026-12-24T17:16:52.603Z"
}
```

`history` lists the failed attempts, oldest first.

`POST /outbox/dead-letters/{id}/requeue` returns `{ "requeued": 1 }`, or `404` for an unknown id.

## Health probes

`GET /health` and `GET /ready` are outside `/api/v1` and public:

```json
{
  "status": "success",
  "data": { "status": "ok", "checks": { "database": "up", "cache": "up" } }
}
```

`/health` has no checks. Their meaning is in [Health checks](deployment.md#health-checks).

## Socket.io

Connect to the server's root address with an access token:

```js
const socket = io('http://localhost:8000', {
  transports: ['websocket'],
  auth: { token: accessToken },
});
```

An `Authorization: Bearer` header works too. Without `transports: ['websocket']`, a load balancer needs sticky sessions.

| Event               | Direction        | Payload                                                                |
| ------------------- | ---------------- | ---------------------------------------------------------------------- |
| `newNotification`   | Server to client | The notification, as in the response above                             |
| `notificationRead`  | Server to client | `{ "notificationId" }`, after it is marked as read, by route or socket |
| `notificationRead`  | Client to server | `{ "notificationId" }`: marks it as read                               |
| `notificationsRead` | Server to client | `{ "all": true }`, after all are marked as read through the API        |
| `ping`              | Client to server | None. The server replies with `pong`                                   |
| `pong`              | Server to client | `{ "message": "pong", "timestamp": 1798132512603 }`                    |
| `exception`         | Server to client | `{ "status": "error", "code", "message", "statusCode", "timestamp" }`  |
| `socketError`       | Server to client | `{ "code", "message", "statusCode", "timestamp" }`                     |

To mark a notification as read over the socket, send its id. The acknowledgement has the same body as `PATCH /notifications/mark/{notificationId}`:

```js
socket.emit('notificationRead', { notificationId }, (response) => {
  // { status: 'success', data: { ...the notification, status: 'read' } }
});
```

A failed message gets no acknowledgement, only the `exception` event.

Errors carry a `code` that is the same in every language, and a `message` translated as described in [Languages](#languages). The text of an internal error is never sent.

| `code`                | Status | Sent                                                                           |
| --------------------- | ------ | ------------------------------------------------------------------------------ |
| `AUTH_REQUIRED`       | 401    | `connect_error`: the handshake has no token                                    |
| `BAD_REQUEST`         | 400    | `exception`: the payload is invalid                                            |
| `AUTH_FAILED`         | 401    | `connect_error`, `exception` or `socketError`: the token or session is refused |
| `FORBIDDEN`           | 403    | `exception`: the message is not allowed                                        |
| `NOT_FOUND`           | 404    | `exception`: the record does not exist or is not yours                         |
| `RATE_LIMIT_EXCEEDED` | 429    | `socketError`: the socket rate limit is reached and the message is dropped     |
| `INTERNAL_ERROR`      | 500    | `connect_error` or `exception`: the server failed                              |

- A browser page whose `Origin` is not in `ALLOWED_ORIGINS` is refused before the connection. Polling gets `403` with `{ "code": 4, "message": "Origin not allowed" }`, and a WebSocket upgrade gets `400` with the text `Origin not allowed`. Clients that send no `Origin`, such as native mobile apps, need only a valid token.
- A refused connection gets `connect_error` with the `message`, and `{ "code", "statusCode" }` in `data`.
- For a deactivated account, a suspended company, a changed password or an ended session, `AUTH_FAILED` carries that reason as its `message`.
- Every client event counts toward the socket rate limit (`SOCKET_RATE_LIMIT_*`, 20 per minute per connection by default).

Reconnect with a fresh access token once the current one expires.

## Related files

- [secur.md](secur.md): roles, sessions, codes and rate limits
- [background-work.md](background-work.md): delivery of notifications and emails
- [testing.md](testing.md#postman): the Postman collection
