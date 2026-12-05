import { Module } from '@nestjs/common';
import { OutboxModule, OutboxStorage } from '@nestjs/outbox';
import { fromTypeOrm, PostgresOutboxStore } from '@nestjs/outbox/postgres';
import { DataSource } from 'typeorm';
import { OutboxHousekeepingJob } from './outbox-housekeeping.job.js';
import { OutboxMetricsSampler } from './outbox-metrics.sampler.js';
import { OutboxFailureMetrics } from './outbox-failure.metrics.js';
import { DeadLettersController } from './dead-letters.controller.js';
import { DeadLetterPolicy } from './dead-letter.policy.js';

@Module({
  imports: [OutboxModule.forRoot()],
  controllers: [DeadLettersController],
  providers: [
    DeadLetterPolicy,
    OutboxHousekeepingJob,
    OutboxMetricsSampler,
    OutboxFailureMetrics,
    {
      provide: PostgresOutboxStore,
      inject: [DataSource, OutboxStorage],
      useFactory: (dataSource: DataSource, storage: OutboxStorage) =>
        // The schema comes from our TypeORM migrations (OutboxSchema), so migration:run stays the only path.
        new PostgresOutboxStore(
          { executor: fromTypeOrm(dataSource), migrate: false },
          storage,
        ),
    },
  ],
})
export class OutboxStoreModule {}
