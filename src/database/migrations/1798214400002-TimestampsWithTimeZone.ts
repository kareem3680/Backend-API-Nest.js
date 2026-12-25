import { MigrationInterface, QueryRunner } from 'typeorm';

const COLUMNS: Record<string, { name: string; default?: string }[]> = {
  companies: [
    { name: 'created_at', default: 'now()' },
    { name: 'updated_at', default: 'now()' },
  ],
  users: [
    { name: 'created_at', default: 'now()' },
    { name: 'updated_at', default: 'now()' },
    { name: 'changed_password_at' },
    { name: 'hire_date', default: 'now()' },
  ],
  notifications: [
    { name: 'created_at', default: 'now()' },
    { name: 'updated_at', default: 'now()' },
  ],
};

// The stored values are UTC, so both directions convert them as UTC, whatever the time zone of
// the database session. Each table is rewritten under an exclusive lock, once.
export class TimestampsWithTimeZone1798214400002 implements MigrationInterface {
  name = 'TimestampsWithTimeZone1798214400002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await this.convert(queryRunner, 'TIMESTAMP WITH TIME ZONE');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await this.convert(queryRunner, 'TIMESTAMP');
  }

  private async convert(queryRunner: QueryRunner, type: string): Promise<void> {
    for (const [table, columns] of Object.entries(COLUMNS)) {
      const changes = columns.flatMap((column) => [
        ...(column.default
          ? [`ALTER COLUMN "${column.name}" DROP DEFAULT`]
          : []),
        `ALTER COLUMN "${column.name}" TYPE ${type} USING "${column.name}" AT TIME ZONE 'UTC'`,
        ...(column.default
          ? [`ALTER COLUMN "${column.name}" SET DEFAULT ${column.default}`]
          : []),
      ]);
      await queryRunner.query(`ALTER TABLE "${table}" ${changes.join(', ')}`);
    }
  }
}
