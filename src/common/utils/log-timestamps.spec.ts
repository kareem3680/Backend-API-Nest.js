import { IsoConsoleLogger } from './iso-console-logger.util.js';
import { LoggerService } from './logger.util.js';

const ISO_UTC = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/;

describe('log timestamps', () => {
  afterEach(() => vi.restoreAllMocks());
  const outputOf = (write: () => void): string => {
    const lines: string[] = [];
    // Winston writes to the console's own stream, which Vitest replaces.
    const { _stdout } = console as unknown as { _stdout: NodeJS.WriteStream };
    for (const stream of new Set([process.stdout, _stdout])) {
      vi.spyOn(stream, 'write').mockImplementation((chunk) => {
        lines.push(String(chunk));
        return true;
      });
    }
    const consoleLog = vi
      .spyOn(console, 'log')
      .mockImplementation((line) => void lines.push(String(line)));
    write();
    consoleLog.mockRestore();
    vi.restoreAllMocks();
    return lines.join('');
  };

  it('are ISO 8601 in UTC in Nest text logs', () => {
    expect(outputOf(() => new IsoConsoleLogger().log('hello'))).toMatch(
      ISO_UTC,
    );
  });

  it('are ISO 8601 in UTC in Nest JSON logs', () => {
    const line = outputOf(() =>
      new IsoConsoleLogger({ json: true }).log('hello'),
    );
    expect((JSON.parse(line) as { timestamp: string }).timestamp).toMatch(
      ISO_UTC,
    );
  });

  it('are ISO 8601 in UTC in application logs', () => {
    expect(outputOf(() => new LoggerService('test').error('hello'))).toMatch(
      ISO_UTC,
    );
  });
});
