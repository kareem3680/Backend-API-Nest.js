import { Module } from '@nestjs/common';
import { OutboxModule, OutboxStorage } from '@nestjs/outbox';
import { fromTypeOrm, PostgresOutboxStore } from '@nestjs/outbox/postgres';
import { DataSource } from 'typeorm';

@Module({
  imports: [OutboxModule.forRoot()],
  providers: [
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
