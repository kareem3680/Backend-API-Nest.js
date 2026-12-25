import { globSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const EXAMPLE = readFileSync('.env.example', 'utf8');
const VALUES = parseEnv(EXAMPLE);
// DB_SSL_CA is listed as a comment: it is only for servers with a private CA.
const DOCUMENTED = [...EXAMPLE.matchAll(/^(?:# )?([A-Z][A-Z_]+)=/gm)].map(
  ([, name]) => name,
);
const EMPTY = [
  'DATABASE_URL',
  'DB_PASSWORD',
  'OBSERVE_APP_KEY',
  'OBSERVE_APP_SECRET',
  'JWT_SECRET',
  'OTP_HMAC_SECRET',
  'SMTP_URL',
  'SUPER_ADMIN_EMAIL',
  'SUPER_ADMIN_PASSWORD',
  'FIREBASE_PROJECT_ID',
  'FIREBASE_PRIVATE_KEY',
  'FIREBASE_CLIENT_EMAIL',
];

const variablesReadInCode = (): string[] => {
  const names = globSync('src/**/*.ts')
    .filter((file) => !file.endsWith('.spec.ts'))
    .flatMap((file) => [
      ...readFileSync(file, 'utf8').matchAll(
        /process\.env\.([A-Z][A-Z_]+)|\.get(?:<\w+>)?\(\s*'([A-Z][A-Z_]+)'/g,
      ),
    ])
    .map(([, fromProcess, fromConfig]) => fromProcess ?? fromConfig);
  return [...new Set(names)];
};

describe('.env.example', () => {
  it.each(EMPTY)('leaves %s empty', (name) => {
    expect(VALUES[name]).toBe('');
  });

  it('lists every variable the code reads', () => {
    const read = variablesReadInCode();

    expect(read).toContain('JWT_SECRET');
    expect(read.filter((name) => !DOCUMENTED.includes(name))).toEqual([]);
  });

  it('lists the same variables as the README', () => {
    const readme = [
      ...readFileSync('README.md', 'utf8').matchAll(/^\| `([A-Z][A-Z_]+)`/gm),
    ].map(([, name]) => name);

    expect([...readme].sort()).toEqual([...DOCUMENTED].sort());
  });
});
