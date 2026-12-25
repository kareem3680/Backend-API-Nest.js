import type { LoggerService } from '../common/utils/logger.util.js';

const UTC_NAMES = ['UTC', 'Etc/UTC'];

/**
 * Stops a production process whose effective time zone is not UTC, and warns elsewhere. Code
 * here never depends on it, but a dependency or a later change could.
 */
export const checkTimeZone = (
  logger: Pick<LoggerService, 'warn'>,
  nodeEnv = process.env.NODE_ENV,
): void => {
  const { timeZone } = new Intl.DateTimeFormat().resolvedOptions();
  if (UTC_NAMES.includes(timeZone)) {
    return;
  }
  const message = `The time zone is ${timeZone}, not UTC: set TZ=UTC`;
  if (nodeEnv === 'production') {
    throw new Error(message);
  }
  logger.warn(message);
};
