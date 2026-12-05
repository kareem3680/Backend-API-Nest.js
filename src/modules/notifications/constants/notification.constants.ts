export const NOTIFICATION_IMPORTANCE = ['low', 'medium', 'high'] as const;

export type NotificationImportance = (typeof NOTIFICATION_IMPORTANCE)[number];
