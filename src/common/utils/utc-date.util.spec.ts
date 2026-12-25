import { parseUtcDate } from './utc-date.util.js';

const iso = (text: string) => {
  const parsed = parseUtcDate(text);
  return (
    parsed && [
      parsed.start.toISOString(),
      ...(parsed.nextDay ? [parsed.nextDay.toISOString()] : []),
    ]
  );
};

describe('parseUtcDate', () => {
  it.each([
    // Cairo's clock goes forward at the end of 23 April 2026 and back at the end of 29 October.
    ['2026-04-24', '2026-04-24T00:00:00.000Z', '2026-04-25T00:00:00.000Z'],
    ['2026-10-29', '2026-10-29T00:00:00.000Z', '2026-10-30T00:00:00.000Z'],
    ['2024-02-29', '2024-02-29T00:00:00.000Z', '2024-03-01T00:00:00.000Z'],
    ['2026-12-31', '2026-12-31T00:00:00.000Z', '2027-01-01T00:00:00.000Z'],
  ])('reads %s as the whole UTC day', (text, start, nextDay) => {
    expect(iso(text)).toEqual([start, nextDay]);
  });

  it.each([
    ['2026-04-24T00:30', '2026-04-24T00:30:00.000Z'],
    ['2026-04-24T00:30:15', '2026-04-24T00:30:15.000Z'],
    ['2026-04-24 00:30:15.5', '2026-04-24T00:30:15.500Z'],
    ['2026-04-24T00:30:15.123456Z', '2026-04-24T00:30:15.123Z'],
    ['2026-04-24T00:30:00+03:00', '2026-04-23T21:30:00.000Z'],
    ['2026-04-24T00:30:00-0530', '2026-04-24T06:00:00.000Z'],
  ])('reads %s as one instant, UTC unless it names an offset', (text, at) => {
    expect(iso(text)).toEqual([at]);
  });

  it.each([
    '',
    'yesterday',
    'Jan 5 2026',
    '01/05/2026',
    '1767225600000',
    '2026',
    '2026-02-30',
    '2026-13-01',
    '2026-01-01T25:00',
  ])('refuses %j', (text) => {
    expect(parseUtcDate(text)).toBeNull();
  });
});
