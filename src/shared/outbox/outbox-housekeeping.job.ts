import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { OnOneInstance, WithoutOverlapping } from '@nestjs/locks';
import { OutboxDeadLetters, OutboxInbox } from '@nestjs/outbox';
import { LoggerService } from '../../common/utils/logger.util.js';

// Inbox entries must outlive any redelivery; dead letters are kept two weeks for inspection or requeue.
const INBOX_RETENTION = '30d';
const DEAD_LETTER_RETENTION_MS = 14 * 24 * 60 * 60 * 1000;

@Injectable()
export class OutboxHousekeepingJob {
  private readonly logger = new LoggerService('outbox');

  constructor(
    private readonly inbox: OutboxInbox,
    private readonly deadLetters: OutboxDeadLetters,
  ) {}

  @Cron('0 3 * * *', { name: 'outbox-housekeeping', timeZone: 'UTC' })
  @OnOneInstance({ key: 'outbox:housekeeping' })
  @WithoutOverlapping()
  async prune(): Promise<{ inbox: number; deadLetters: number }> {
    const inbox = await this.inbox.prune(INBOX_RETENTION);
    const deadLetters = await this.deadLetters.purge({
      failedBefore: Date.now() - DEAD_LETTER_RETENTION_MS,
    });

    this.logger.info('Outbox pruned', { inbox, deadLetters });
    return { inbox, deadLetters };
  }
}
