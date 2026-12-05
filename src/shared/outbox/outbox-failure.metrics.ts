import {
  Injectable,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { OutboxEvents } from '@nestjs/outbox';
import type { Subscription } from 'rxjs';
import { AppMetrics } from '../observability/app-metrics.service.js';

/**
 * Counts failed outbox deliveries. The relay runs outside any operation Observe traces,
 * so a consumer's error can't be captured as an error event; this counter is what an
 * alert can watch, next to the relay's warning log line.
 */
@Injectable()
export class OutboxFailureMetrics
  implements OnModuleInit, OnApplicationShutdown
{
  private subscription?: Subscription;

  constructor(
    private readonly events: OutboxEvents,
    private readonly metrics: AppMetrics,
  ) {}

  onModuleInit(): void {
    this.subscription = this.events.events$.subscribe((event) => {
      if (event.type === 'retry-scheduled') {
        this.metrics.outboxFailures(event.message.topic, 'retried');
      } else if (event.type === 'dead-lettered') {
        this.metrics.outboxFailures(event.message.topic, 'dead_lettered');
      }
    });
  }

  // Not on module destroy: the relay drains then, and may still report failures.
  onApplicationShutdown(): void {
    this.subscription?.unsubscribe();
  }
}
