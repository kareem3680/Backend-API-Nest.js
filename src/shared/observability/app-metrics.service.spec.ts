import { TracerService } from '@nestjs/observe';
import { AppMetrics } from './app-metrics.service.js';

describe('AppMetrics', () => {
  const increment = vi.fn();
  const setValue = vi.fn();
  const tracer = {
    counter: vi.fn((..._args: unknown[]) => ({ increment })),
    gauge: vi.fn((..._args: unknown[]) => ({ setValue })),
  };
  const metrics = new AppMetrics(tracer as unknown as TracerService);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('counts deliveries by channel and outcome only', () => {
    metrics.notificationDeliveries('push', 'failed', 3);

    expect(tracer.counter).toHaveBeenCalledWith(
      'notification_deliveries_total',
      expect.objectContaining({ labels: ['channel', 'outcome'] }),
    );
    expect(increment).toHaveBeenCalledWith(
      { channel: 'push', outcome: 'failed' },
      3,
    );
  });

  it('records nothing for an empty batch', () => {
    metrics.notificationDeliveries('socket', 'delivered', 0);
    metrics.pushTokensRemoved(0);

    expect(increment).not.toHaveBeenCalled();
  });

  it('counts outbox failures by topic and outcome only', () => {
    metrics.outboxFailures('user.created', 'dead_lettered');

    expect(tracer.counter).toHaveBeenCalledWith(
      'outbox_failures_total',
      expect.objectContaining({ labels: ['topic', 'outcome'] }),
    );
    expect(increment).toHaveBeenCalledWith({
      topic: 'user.created',
      outcome: 'dead_lettered',
    });
  });

  it('reports store-wide outbox values as peak gauges', () => {
    metrics.outbox({ pending: 4, deadLetters: 1, lagMs: 250 });

    expect(tracer.gauge.mock.calls.map(([name]) => name)).toEqual([
      'outbox_pending',
      'outbox_dead_letters',
      'outbox_lag_ms',
    ]);
    expect(tracer.gauge).toHaveBeenCalledWith(
      'outbox_lag_ms',
      expect.objectContaining({ kind: 'peak' }),
    );
    expect(setValue.mock.calls).toEqual([[4], [1], [250]]);
  });
});
