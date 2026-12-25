import { readFileSync } from 'node:fs';

const COMPOSE = readFileSync('compose.yaml', 'utf8').replaceAll('\r', '');
const blockOf = (header: RegExp): string => {
  const [, block] = new RegExp(
    `^${header.source}\\n((?: *\\n|${/^\s*/.exec(header.source)![0]}  .*\\n)+)`,
    'm',
  ).exec(COMPOSE)!;
  return block;
};

describe('compose.yaml', () => {
  // Process 1 ignores SIGTERM until the app handles it, so a stop during startup would hang.
  it('runs the app containers under an init process that forwards signals', () => {
    expect(blockOf(/x-app: &app/)).toMatch(/^ {2}init: true$/m);
    for (const service of ['migrate', 'app']) {
      const block = blockOf(new RegExp(`  ${service}:`));
      expect(block).toMatch(/^ {4}<<: \*app$/m);
      expect(block).not.toMatch(/init:/);
    }
  });
});
