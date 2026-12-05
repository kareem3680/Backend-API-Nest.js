import type {} from '@nestjs/i18n';
import type errors from './en/errors.json';
import type mail from './en/mail.json';
import type messages from './en/messages.json';
import type validation from './en/validation.json';

export interface Translations {
  errors: typeof errors;
  mail: typeof mail;
  messages: typeof messages;
  validation: typeof validation;
}

declare module '@nestjs/i18n' {
  interface I18nTypes {
    translations: Translations;
  }
}
