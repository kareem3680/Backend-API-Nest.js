import { MigrationInterface, QueryRunner } from 'typeorm';

export class NotificationReads1796395159304 implements MigrationInterface {
  name = 'NotificationReads1796395159304';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "notification_reads" ("notification_id" uuid NOT NULL, "user_id" uuid NOT NULL, "read_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_5c38c21e1fb176c9f55575cd678" PRIMARY KEY ("notification_id", "user_id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_8a89aac7f3083b0fceadc99c40" ON "notification_reads"  ("user_id") `,
    );
    await queryRunner.query(
      `ALTER TABLE "notification_reads" ADD CONSTRAINT "FK_30122217fe6ea5e114793efd4d5" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification_reads" ADD CONSTRAINT "FK_8a89aac7f3083b0fceadc99c404" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    // The shared status column could only say "someone read it": carry that over to the direct recipients.
    await queryRunner.query(
      `INSERT INTO "notification_reads" ("notification_id", "user_id", "read_at") SELECT n."id", u."id", n."updated_at" FROM "notifications" n CROSS JOIN LATERAL jsonb_array_elements_text(n."to_user") AS r("user_id") JOIN "users" u ON u."id"::text = r."user_id" WHERE n."status" = 'read' AND jsonb_typeof(n."to_user") = 'array' ON CONFLICT DO NOTHING`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "notification_reads" DROP CONSTRAINT "FK_8a89aac7f3083b0fceadc99c404"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification_reads" DROP CONSTRAINT "FK_30122217fe6ea5e114793efd4d5"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_8a89aac7f3083b0fceadc99c40"`,
    );
    await queryRunner.query(`DROP TABLE "notification_reads"`);
  }
}
