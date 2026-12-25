import { spawnSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pathToFileURL } from 'url';

// Local midnight on 1 June, which is only this instant when the process runs in UTC.
const UTC_JUNE = '2026-06-01T00:00:00.000Z';

describe('load-env', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'load-env-'));
    writeFileSync(join(dir, '.env'), 'NODE_ENV=production\nLOG_LEVEL=warn\n');
  });
  afterAll(() => rmSync(dir, { recursive: true }));

  const load = (env: Record<string, string> = {}, cwd = dir) => {
    const url = pathToFileURL(join(import.meta.dirname, 'load-env.ts')).href;
    const { NODE_ENV: _, LOG_LEVEL: __, TZ: ___, ...inherited } = process.env;
    const child = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `await import(${JSON.stringify(url)});
         console.log(process.env.NODE_ENV, process.env.LOG_LEVEL, new Date(2026, 5, 1).toISOString());`,
      ],
      { cwd, env: { ...inherited, ...env }, encoding: 'utf8' },
    );
    expect(child.stderr).toBe('');
    return child.stdout.trim();
  };

  it('sets the variables of the file', () => {
    expect(load()).toBe(`production warn ${UTC_JUNE}`);
  });

  it('keeps the variables already set', () => {
    expect(load({ LOG_LEVEL: 'debug' })).toBe(`production debug ${UTC_JUNE}`);
  });

  it('runs in UTC whatever the zone of the machine, unless TZ says otherwise', () => {
    expect(load({ TZ: 'Africa/Cairo' })).toBe(
      'production warn 2026-05-31T21:00:00.000Z',
    );
  });

  it('leaves the file alone in tests, and does without one', () => {
    expect(load({ NODE_ENV: 'test' })).toBe(`test undefined ${UTC_JUNE}`);
    expect(load({}, tmpdir())).toBe(`undefined undefined ${UTC_JUNE}`);
  });

  it.each([
    ['main.ts', './config/load-env.js'],
    ['seed.ts', './config/load-env.js'],
    ['database/data-source.ts', '../config/load-env.js'],
  ])('is the first import of %s', (entry, path) => {
    const source = readFileSync(join(import.meta.dirname, '..', entry), 'utf8');
    expect(/^import .*$/m.exec(source)?.[0]).toBe(`import '${path}';`);
  });
});
