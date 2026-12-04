import { ConfigService } from '@nestjs/config';
import type { ObserveOptions } from '@nestjs/observe';
import type { Request } from '../common/interfaces/request.interface.js';
import { HEALTH_PATHS } from '../common/constants/index.js';

export const OBSERVE_SERVICE_ID = 'api-postgre-sql';

// Expected outcomes: reported without their span tree, to keep event usage down.
const SKIPPED_SPAN_STATUSES = [400, 401, 403, 404];

export const observeOptions = (config: ConfigService): ObserveOptions => {
  const environment = config.get<string>('NODE_ENV', 'development');
  const appKey = config.get<string>('OBSERVE_APP_KEY');
  const appSecret = config.get<string>('OBSERVE_APP_SECRET');
  const tags = { environment };

  return {
    // Without keys the agent stays off instead of sending refused batches; tests never report.
    enabled: environment !== 'test' && Boolean(appKey && appSecret),
    appKey,
    appSecret,
    serviceId: OBSERVE_SERVICE_ID,
    forwardLogs: true,
    skipSpans: SKIPPED_SPAN_STATUSES,
    http: {
      ignore: HEALTH_PATHS,
      tags,
      // The agent accepts undefined for anonymous requests; only the user's UUID is reported.
      getUserId: (req: Request) => req.user?.id as string,
    },
    ws: { tags },
    jobs: { tags },
  };
};
