import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { SUPPORTED_LOCALES } from './i18n.constants.js';

type Catalog = { [key: string]: string | Catalog };

const flatten = (catalog: Catalog, prefix = ''): Map<string, string> =>
  new Map(
    Object.entries(catalog).flatMap(([key, value]) =>
      typeof value === 'string'
        ? [[`${prefix}${key}`, value] as const]
        : [...flatten(value, `${prefix}${key}.`)],
    ),
  );

const load = (locale: string): Map<string, string> => {
  const dir = join(import.meta.dirname, locale);
  return new Map(
    readdirSync(dir).flatMap((file) => [
      ...flatten(
        JSON.parse(readFileSync(join(dir, file), 'utf8')) as Catalog,
        `${file.replace(/\.json$/, '')}.`,
      ),
    ]),
  );
};

const placeholders = (message: string) =>
  [...message.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

// English keeps class-validator's own text for built-in constraints, so only other locales list them.
const BUILT_IN_CONSTRAINT =
  /^validation\.(is[A-Z]\w*|matches|min|max|minLength|maxLength|whitelistValidation)$/;

describe('translation catalogs', () => {
  const english = load('en');

  it.each(SUPPORTED_LOCALES.filter((locale) => locale !== 'en'))(
    '%s has every English message, with the same placeholders',
    (locale) => {
      const catalog = load(locale);

      for (const [key, message] of english) {
        expect(catalog.has(key), key).toBe(true);
        expect(placeholders(catalog.get(key)!), key).toEqual(
          placeholders(message),
        );
      }
      for (const key of catalog.keys()) {
        expect(english.has(key) || BUILT_IN_CONSTRAINT.test(key), key).toBe(
          true,
        );
      }
    },
  );
});
