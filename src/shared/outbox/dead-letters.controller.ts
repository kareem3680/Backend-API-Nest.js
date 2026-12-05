import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import { t } from '@nestjs/i18n';
import { OutboxDeadLetters, type OutboxDeadLetter } from '@nestjs/outbox';
import { DeadLetterPolicy } from './dead-letter.policy.js';
import { DeadLetterQueryDto } from './dto/dead-letter-query.dto.js';
import { LoggerService } from '../../common/utils/logger.util.js';

// Messages that failed for good. Payloads hold ids only; requeueing keeps the message id, so
// consumers that already processed it skip it.
@Controller('outbox/dead-letters')
@Can(DeadLetterPolicy, 'manage')
export class DeadLettersController {
  private readonly logger = new LoggerService('outbox');

  constructor(private readonly deadLetters: OutboxDeadLetters) {}

  @Get()
  async list(
    @Query() { topic, page, limit }: DeadLetterQueryDto,
  ): Promise<OutboxDeadLetter[]> {
    return this.deadLetters.list({
      topic,
      limit,
      offset: (page - 1) * limit,
    });
  }

  @Get(':id')
  async get(@Param('id') id: string): Promise<OutboxDeadLetter> {
    const deadLetter = await this.deadLetters.get(id);
    if (!deadLetter) {
      throw new NotFoundException(t('errors.outbox.deadLetterNotFound'));
    }
    return deadLetter;
  }

  @Post(':id/requeue')
  @HttpCode(HttpStatus.OK)
  async requeue(@Param('id') id: string): Promise<{ requeued: number }> {
    const requeued = await this.deadLetters.requeue(id);
    if (requeued === 0) {
      throw new NotFoundException(t('errors.outbox.deadLetterNotFound'));
    }
    this.logger.info('Dead letter requeued', { id });
    return { requeued };
  }
}
