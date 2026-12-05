import { OutboxEvents, type OutboxMessage } from '@nestjs/outbox';
import { OutboxFailureMetrics } from './outbox-failure.metrics.js';
import { AppMetrics } from '../observability/app-metrics.service.js';

describe('OutboxFailureMetrics', () => {
  const message = {
    id: 'm1',
    topic: 'notification.created',
  } as unknown as OutboxMessage;
  let events: OutboxEvents;
  let metrics: { outboxFailures: ReturnType<typeof vi.fn> };
  let failures: OutboxFailureMetrics;

  beforeEach(() => {
    events = new OutboxEvents();
    metrics = { outboxFailures: vi.fn() };
    failures = new OutboxFailureMetrics(
      events,
      metrics as unknown as AppMetrics,
    );
    failures.onModuleInit();
  });

  it('counts retries and dead letters by topic, and nothing else', () => {
    const error = new Error('smtp down');
    events.emit({
      type: 'retry-scheduled',
      message,
      transport: 'local',
      error,
      attempt: 1,
      delayMs: 1000,
    });
    events.emit({
      type: 'dead-lettered',
      message,
      transport: 'local',
      error,
      attempt: 5,
      reason: 'exhausted',
    });
    events.emit({
      type: 'published',
      message,
      transport: 'local',
      durationMs: 3,
    });
    events.emit({ type: 'lease-lost', message });

    expect(metrics.outboxFailures.mock.calls).toEqual([
      ['notification.created', 'retried'],
      ['notification.created', 'dead_lettered'],
    ]);
  });

  it('stops counting at shutdown', () => {
    failures.onApplicationShutdown();

    events.emit({
      type: 'retry-scheduled',
      message,
      transport: 'local',
      error: new Error('x'),
      attempt: 1,
      delayMs: 1000,
    });

    expect(metrics.outboxFailures).not.toHaveBeenCalled();
  });
});
