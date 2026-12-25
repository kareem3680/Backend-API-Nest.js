import { isISO8601 } from 'class-validator';

const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME =
  /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?$/i;

/** A date from a client: one instant, or for a date without a time the whole UTC day. */
export interface UtcDate {
  start: Date;
  /** The start of the next UTC day; only set for a date without a time. */
  nextDay?: Date;
}

/** Reads an ISO 8601 date; one without an offset is UTC, never the server's local time. */
export const parseUtcDate = (text: string): UtcDate | null => {
  if (!isISO8601(text, { strict: true })) {
    return null;
  }
  if (DATE_ONLY.test(text)) {
    const start = new Date(`${text}T00:00:00.000Z`);
    return { start, nextDay: new Date(start.getTime() + DAY_MS) };
  }
  const [, date, time, offset = 'Z'] = DATE_TIME.exec(text) ?? [];
  if (!date) {
    return null;
  }
  const zone = offset.toUpperCase().replace(/^([+-]\d{2})(\d{2})$/, '$1:$2');
  const start = new Date(`${date}T${time}${zone}`);
  return Number.isNaN(start.getTime()) ? null : { start };
};
