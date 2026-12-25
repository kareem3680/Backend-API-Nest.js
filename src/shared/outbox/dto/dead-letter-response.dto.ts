import type { OutboxAttempt, OutboxDeadLetter } from '@nestjs/outbox';

type Attempt = Omit<OutboxAttempt, 'at'> & { at: string };

/** A dead letter with its times as ISO 8601 UTC, like every other response. */
export interface DeadLetterResponse extends Omit<
  OutboxDeadLetter,
  'createdAt' | 'failedAt' | 'history'
> {
  createdAt: string;
  failedAt: string;
  history: Attempt[];
}

const toIso = (epochMs: number): string => new Date(epochMs).toISOString();

export const toDeadLetterResponse = (
  deadLetter: OutboxDeadLetter,
): DeadLetterResponse => ({
  ...deadLetter,
  createdAt: toIso(deadLetter.createdAt),
  failedAt: toIso(deadLetter.failedAt),
  history: deadLetter.history.map((attempt) => ({
    ...attempt,
    at: toIso(attempt.at),
  })),
});
