import { checkTimeZone } from './time-zone.js';

const inZone = (timeZone: string) =>
  vi
    .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
    .mockReturnValue({ timeZone } as Intl.ResolvedDateTimeFormatOptions);

describe('checkTimeZone', () => {
  const logger = { warn: vi.fn() };
  beforeEach(() => logger.warn.mockClear());
  afterEach(() => vi.restoreAllMocks());

  it.each(['UTC', 'Etc/UTC'])('accepts %s silently', (zone) => {
    inZone(zone);
    checkTimeZone(logger, 'production');
    expect(logger.warn).not.toHaveBeenCalled();
  });

  // London is at UTC+0 in winter only.
  it.each(['Africa/Cairo', 'Europe/London'])(
    'refuses %s in production and warns elsewhere',
    (zone) => {
      inZone(zone);
      expect(() => checkTimeZone(logger, 'production')).toThrow(/TZ=UTC/);
      expect(logger.warn).not.toHaveBeenCalled();

      checkTimeZone(logger, 'development');
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining(zone));
    },
  );
});
