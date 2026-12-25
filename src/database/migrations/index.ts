import { InitialSchema1796395123001 } from './1796395123001-InitialSchema.js';
import { NotificationReads1796395159304 } from './1796395159304-NotificationReads.js';
import { CompanySuspensionGate1796395159305 } from './1796395159305-CompanySuspensionGate.js';
import { RefreshTokens1796398952527 } from './1796398952527-RefreshTokens.js';
import { OutboxSchema1796404373885 } from './1796404373885-OutboxSchema.js';
import { LocksAndNotificationRetention1796407902003 } from './1796407902003-LocksAndNotificationRetention.js';
import { NormalizedTables1796493057685 } from './1796493057685-NormalizedTables.js';
import { ForeignKeysAndUniqueIndexes1796493057686 } from './1796493057686-ForeignKeysAndUniqueIndexes.js';
import { VerificationCodes1798123900708 } from './1798123900708-VerificationCodes.js';
import { NormalizeUserEmails1798128114729 } from './1798128114729-NormalizeUserEmails.js';
import { SessionVersion1798214400001 } from './1798214400001-SessionVersion.js';
import { TimestampsWithTimeZone1798214400002 } from './1798214400002-TimestampsWithTimeZone.js';

export const MIGRATIONS = [
  InitialSchema1796395123001,
  NotificationReads1796395159304,
  CompanySuspensionGate1796395159305,
  RefreshTokens1796398952527,
  OutboxSchema1796404373885,
  LocksAndNotificationRetention1796407902003,
  NormalizedTables1796493057685,
  ForeignKeysAndUniqueIndexes1796493057686,
  VerificationCodes1798123900708,
  NormalizeUserEmails1798128114729,
  SessionVersion1798214400001,
  TimestampsWithTimeZone1798214400002,
];
