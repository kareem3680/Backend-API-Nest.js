export const FCM_ERROR_MESSAGES = {
  TOKEN_REQUIRED: 'FCM token is required',
  SEND_FAILED: 'FCM send failed',
  BATCH_SEND_FAILED: 'FCM batch send failed',
} as const;

export const FCM_BATCH_SIZE = 500;

// Only these errors mean the token is dead; any other failure may be transient.
export const FCM_INVALID_TOKEN_ERRORS: readonly string[] = [
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
];
