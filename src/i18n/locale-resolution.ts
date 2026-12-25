import { AcceptLanguageLocaleResolver, type I18nService } from '@nestjs/i18n';

type Headers = Record<string, string | string[] | undefined>;

const acceptLanguage = new AcceptLanguageLocaleResolver();

const fromAcceptLanguage = (
  i18n: I18nService,
  headers: Headers,
): string | undefined => {
  for (const candidate of acceptLanguage.resolve({ headers, query: {} }) ??
    []) {
    const locale = i18n.matchLocale(candidate);
    if (locale) {
      return locale;
    }
  }
  return undefined;
};

/** The request's language, for code that runs outside @nestjs/i18n's request context. */
export const requestLocale = (i18n: I18nService, headers: Headers): string =>
  fromAcceptLanguage(i18n, headers) ?? i18n.defaultLocale;

/**
 * A socket's language: the handshake's `auth.locale`, then its `Accept-Language`, then the
 * default. A value that is missing, not a string or unsupported moves on to the next source.
 */
export const socketLocale = (
  i18n: I18nService,
  handshake: { auth?: Record<string, unknown>; headers: Headers },
): string =>
  i18n.matchLocale(handshake.auth?.locale as string) ??
  requestLocale(i18n, handshake.headers);
