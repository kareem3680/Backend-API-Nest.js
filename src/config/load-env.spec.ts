import { spawnSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pathToFileURL } from 'url';

describe('load-env', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'load-env-'));
    writeFileSync(join(dir, '.env'), 'NODE_ENV=production\nLOG_LEVEL=warn\n');
  });
  afterAll(() => rmSync(dir, { recursive: true }));

  const load = (env: Record<string, string> = {}, cwd = dir) => {
    const url = pathToFileURL(join(import.meta.dirname, 'load-env.ts')).href;
    const { NODE_ENV: _, LOG_LEVEL: __, ...inherited } = process.env;
    const child = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `await import(${JSON.stringify(url)});
         console.log(process.env.NODE_ENV, process.env.LOG_LEVEL);`,
      ],
      { cwd, env: { ...inherited, ...env }, encoding: 'utf8' },
    );
    expect(child.stderr).toBe('');
    return child.stdout.trim();
  };

  it('sets the variables of the file', () => {
    expect(load()).toBe('production warn');
  });

  it('keeps the variables already set', () => {
    expect(load({ LOG_LEVEL: 'debug' })).toBe('production debug');
  });

  it('leaves the file alone in tests, and does without one', () => {
    expect(load({ NODE_ENV: 'test' })).toBe('test undefined');
    expect(load({}, tmpdir())).toBe('undefined undefined');
  });

  it.each(['main.ts', 'seed.ts'])('is the first import of %s', (entry) => {
    const source = readFileSync(join(import.meta.dirname, '..', entry), 'utf8');
    expect(/^import .*$/m.exec(source)?.[0]).toBe(
      "import './config/load-env.js';",
    );
  });
});
