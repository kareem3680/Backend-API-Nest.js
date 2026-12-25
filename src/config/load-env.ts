import { existsSync } from 'fs';

// Entry points import this first: the logger and the app module read NODE_ENV and LOG_LEVEL
// while they are being imported, before ConfigModule loads the file. Variables already set win.
if (process.env.NODE_ENV !== 'test' && existsSync('.env')) {
  process.loadEnvFile('.env');
}
