import { MigrationInterface, QueryRunner } from 'typeorm';

// Each of these duplicated a UNIQUE constraint on the same column.
const DUPLICATE_UNIQUE_INDEXES: [
  table: string,
  name: string,
  column: string,
][] = [
  ['companies', 'IDX_3dacbb3eb4f095e29372ff8e13', 'name'],
  ['companies', 'IDX_a56591595525a3be9cf5fc1c4b', 'tax_number'],
  ['companies', 'IDX_c132e754ee4d02005404d4d86d', 'commercial_register_number'],
  ['companies', 'IDX_d0af6f5866201d5cb424767744', 'email'],
  ['users', 'IDX_97672ac88f789774dd47f7c8be', 'email'],
];

export class ForeignKeysAndUniqueIndexes1796493057686 implements MigrationInterface {
  name = 'ForeignKeysAndUniqueIndexes1796493057686';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const [{ count }] = (await queryRunner.query(
      `SELECT count(*)::int AS "count" FROM "users" WHERE "role" = 'super-admin'`,
    )) as { count: number }[];
    if (count > 1) {
      throw new Error(
        `${count} super admins found; only one may exist. Change the role of the others, then migrate again.`,
      );
    }

    for (const [, name] of DUPLICATE_UNIQUE_INDEXES) {
      await queryRunner.query(`DROP INDEX IF EXISTS "public"."${name}"`);
    }

    // References to rows that are gone would fail the new foreign keys. They are cleared,
    // not deleted: the notifications and companies themselves stay.
    await queryRunner.query(
      `UPDATE "notifications" n SET "from_user_id" = NULL WHERE n."from_user_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "users" u WHERE u."id" = n."from_user_id")`,
    );
    await queryRunner.query(
      `UPDATE "notifications" n SET "company_id" = NULL WHERE n."company_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "companies" c WHERE c."id" = n."company_id")`,
    );
    await queryRunner.query(
      `UPDATE "companies" c SET "created_by" = NULL WHERE c."created_by" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "users" u WHERE u."id" = c."created_by")`,
    );
    await queryRunner.query(
      `UPDATE "companies" c SET "updated_by" = NULL WHERE c."updated_by" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "users" u WHERE u."id" = c."updated_by")`,
    );

    await queryRunner.query(
      `CREATE INDEX "IDX_9991d25b571eb593c19f4208fa" ON "companies"  ("updated_by") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_ca4df9b8772f1c1a02f3a56055" ON "companies"  ("created_by") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "users_single_super_admin_idx" ON "users"  ("role") WHERE "role" = 'super-admin'`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_44842273b97d2094bc2e3a31d4" ON "notifications"  ("from_user_id") `,
    );
    await queryRunner.query(
      `ALTER TABLE "companies" ADD CONSTRAINT "FK_ca4df9b8772f1c1a02f3a560555" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "companies" ADD CONSTRAINT "FK_9991d25b571eb593c19f4208fae" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD CONSTRAINT "FK_44842273b97d2094bc2e3a31d4a" FOREIGN KEY ("from_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD CONSTRAINT "FK_c642fb845de2edcae46635863ab" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT "FK_c642fb845de2edcae46635863ab"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT "FK_44842273b97d2094bc2e3a31d4a"`,
    );
    await queryRunner.query(
      `ALTER TABLE "companies" DROP CONSTRAINT "FK_9991d25b571eb593c19f4208fae"`,
    );
    await queryRunner.query(
      `ALTER TABLE "companies" DROP CONSTRAINT "FK_ca4df9b8772f1c1a02f3a560555"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_44842273b97d2094bc2e3a31d4"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."users_single_super_admin_idx"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_ca4df9b8772f1c1a02f3a56055"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_9991d25b571eb593c19f4208fa"`,
    );
    for (const [table, name, column] of DUPLICATE_UNIQUE_INDEXES) {
      await queryRunner.query(
        `CREATE UNIQUE INDEX "${name}" ON "${table}" ("${column}")`,
      );
    }
  }
}
