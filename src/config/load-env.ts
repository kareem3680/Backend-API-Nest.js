import { existsSync } from 'fs';

// Entry points import this first: the logger and the app module read NODE_ENV and LOG_LEVEL
// while they are being imported, before ConfigModule loads the file. Variables already set win.
if (process.env.NODE_ENV !== 'test' && existsSync('.env')) {
  process.loadEnvFile('.env');
}
// Without an explicit zone the process would run in the machine's. Node applies a change at once.
process.env.TZ ||= 'UTC';
