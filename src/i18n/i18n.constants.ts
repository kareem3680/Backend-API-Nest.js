export const DEFAULT_LOCALE = 'en';
export const SUPPORTED_LOCALES = [DEFAULT_LOCALE, 'ar'] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

/** A locale read back from storage (an outbox message), or the default. */
export const supportedLocaleOr = (locale: unknown): SupportedLocale =>
  SUPPORTED_LOCALES.includes(locale as SupportedLocale)
    ? (locale as SupportedLocale)
    : DEFAULT_LOCALE;
