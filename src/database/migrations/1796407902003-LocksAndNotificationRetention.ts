import { MigrationInterface, QueryRunner } from 'typeorm';

export class LocksAndNotificationRetention1796407902003 implements MigrationInterface {
  name = 'LocksAndNotificationRetention1796407902003';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Not generated: TypeORM has no entity for sequences. It hands out the locks' fencing tokens.
    await queryRunner.query(`CREATE SEQUENCE "locks_fencing_token_seq"`);
    await queryRunner.query(
      `CREATE TABLE "locks" ("key" text NOT NULL, "owner" text, "fencing_token" bigint NOT NULL, "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, CONSTRAINT "PK_c6e1e10d298aec42ba087dd57e5" PRIMARY KEY ("key"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "notifications_created_at_idx" ON "notifications"  ("created_at") `,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "public"."notifications_created_at_idx"`,
    );
    await queryRunner.query(`DROP TABLE "locks"`);
    await queryRunner.query(`DROP SEQUENCE "locks_fencing_token_seq"`);
  }
}
