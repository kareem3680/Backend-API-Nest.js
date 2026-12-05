export const FCM_MESSAGING = Symbol('FCM_MESSAGING');

export const FCM_BATCH_SIZE = 500;

// Only these errors mean the token is dead; any other failure may be transient.
export const FCM_INVALID_TOKEN_ERRORS: readonly string[] = [
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
];
