import { Injectable } from '@nestjs/common';
import { TracerService } from '@nestjs/observe';

export type DeliveryChannel = 'socket' | 'push';
export type DeliveryOutcome = 'delivered' | 'failed';
export type EmailKind =
  'welcome' | 'reset-code' | 'email-change-code' | 'email-changed';
export type EmailOutcome = 'sent' | 'rejected' | 'failed';
export type OutboxFailureOutcome = 'retried' | 'dead_lettered';

export interface OutboxSnapshot {
  pending: number;
  deadLetters: number;
  lagMs: number;
}

// Labels hold fixed values only: never ids, tokens or other per-request data.
@Injectable()
export class AppMetrics {
  constructor(private readonly tracer: TracerService) {}

  notificationDeliveries(
    channel: DeliveryChannel,
    outcome: DeliveryOutcome,
    count: number,
  ): void {
    if (count > 0) {
      this.tracer
        .counter<'channel' | 'outcome'>('notification_deliveries_total', {
          description: 'Notification deliveries per recipient or device',
          labels: ['channel', 'outcome'],
        })
        .increment({ channel, outcome }, count);
    }
  }

  pushTokensRemoved(count: number): void {
    if (count > 0) {
      this.tracer
        .counter('push_tokens_removed_total', {
          description: 'Device tokens removed after FCM reported them invalid',
        })
        .increment(count);
    }
  }

  emails(mail: EmailKind, outcome: EmailOutcome): void {
    this.tracer
      .counter<'mail' | 'outcome'>('emails_total', {
        description: 'Email send attempts by mail and outcome',
        labels: ['mail', 'outcome'],
      })
      .increment({ mail, outcome });
  }

  notificationsDeleted(count: number): void {
    this.tracer
      .counter('notifications_deleted_total', {
        description: 'Notifications deleted by the retention job',
      })
      .increment(count);
  }

  /** `topic` comes from our own code, so it stays a short fixed list. */
  outboxFailures(topic: string, outcome: OutboxFailureOutcome): void {
    this.tracer
      .counter<'topic' | 'outcome'>('outbox_failures_total', {
        description: 'Outbox deliveries that failed, by topic and what follows',
        labels: ['topic', 'outcome'],
      })
      .increment({ topic, outcome });
  }

  // Store-wide values: every instance reads the same ones, so the highest is kept.
  outbox({ pending, deadLetters, lagMs }: OutboxSnapshot): void {
    const gauge = (name: string, description: string, value: number) =>
      this.tracer.gauge(name, { description, kind: 'peak' }).setValue(value);
    gauge('outbox_pending', 'Outbox messages not yet published', pending);
    gauge(
      'outbox_dead_letters',
      'Outbox messages that ran out of retries',
      deadLetters,
    );
    gauge('outbox_lag_ms', 'Wait of the oldest due outbox message', lagMs);
  }
}
