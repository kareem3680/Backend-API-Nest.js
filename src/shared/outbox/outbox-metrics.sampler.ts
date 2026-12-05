import {
  Injectable,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { OutboxRelay } from '@nestjs/outbox';
import { AppMetrics } from '../observability/app-metrics.service.js';
import { LoggerService } from '../../common/utils/logger.util.js';

const SAMPLE_INTERVAL_MS = 60_000;

// A plain timer rather than @Interval: a scheduled job would be traced, and billed, once a minute.
@Injectable()
export class OutboxMetricsSampler
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new LoggerService('outbox');
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly relay: OutboxRelay,
    private readonly metrics: AppMetrics,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.sample(), SAMPLE_INTERVAL_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
  }

  async sample(): Promise<void> {
    try {
      const { pending, deadLetters, lagMs } = await this.relay.stats();
      this.metrics.outbox({ pending, deadLetters, lagMs });
    } catch (error) {
      this.logger.warn('Outbox stats unavailable', {
        error: (error as Error).message,
      });
    }
  }
}
