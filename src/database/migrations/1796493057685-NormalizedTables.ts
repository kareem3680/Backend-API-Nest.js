import { MigrationInterface, QueryRunner } from 'typeorm';

// A JSON column that isn't an array would make the *_array_elements functions fail.
const elements = (fn: 'json' | 'jsonb', column: string) =>
  `${fn}_array_elements_text(CASE WHEN ${fn}_typeof(${column}) = 'array' THEN ${column} ELSE '[]'::${fn} END)`;

export class NormalizedTables1796493057685 implements MigrationInterface {
  name = 'NormalizedTables1796493057685';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "user_fcm_tokens" ("token" character varying NOT NULL, "user_id" uuid NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_9acd2767cf71e4107b4dfd3fcb0" PRIMARY KEY ("token"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "user_fcm_tokens_user_id_idx" ON "user_fcm_tokens"  ("user_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "password_reset_codes" ("user_id" uuid NOT NULL, "code_hash" character varying NOT NULL, "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "verified" boolean NOT NULL DEFAULT false, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_421ca49f5a7b180365035267ca6" PRIMARY KEY ("user_id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "password_reset_requests" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "user_id" uuid NOT NULL, "requested_at" TIMESTAMP WITH TIME ZONE NOT NULL, CONSTRAINT "PK_4aa83fc224280f3c94c3e214d65" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "password_reset_requests_user_id_requested_at_idx" ON "password_reset_requests"  ("user_id", "requested_at") `,
    );
    await queryRunner.query(
      `CREATE TABLE "notification_target_users" ("notification_id" uuid NOT NULL, "user_id" uuid NOT NULL, CONSTRAINT "PK_354c4a8c267fd030e5f3887e97e" PRIMARY KEY ("notification_id", "user_id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_a221835ee2efdeaa233d9197d2" ON "notification_target_users"  ("user_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "notification_target_roles" ("notification_id" uuid NOT NULL, "role" "public"."users_role_enum" NOT NULL, CONSTRAINT "PK_25a4184b8268251049f43e1f83d" PRIMARY KEY ("notification_id", "role"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "user_fcm_tokens" ADD CONSTRAINT "FK_869ca568c4ec52322f1681b1a3f" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "password_reset_codes" ADD CONSTRAINT "FK_421ca49f5a7b180365035267ca6" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "password_reset_requests" ADD CONSTRAINT "FK_8a8bf5831893c4b0c63f999c2d0" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification_target_users" ADD CONSTRAINT "FK_56d746379403e25ae3e2bdeb463" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification_target_users" ADD CONSTRAINT "FK_a221835ee2efdeaa233d9197d2d" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification_target_roles" ADD CONSTRAINT "FK_f076e341443dd1e2597f688ed45" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );

    // Data. A device token held by several accounts goes to the one updated last, as a sign-in
    // there was the latest to claim it.
    await queryRunner.query(
      `INSERT INTO "user_fcm_tokens" ("token", "user_id") SELECT DISTINCT ON (t."token") t."token", u."id" FROM "users" u CROSS JOIN LATERAL ${elements('json', 'u."fcm_tokens"')} AS t("token") WHERE t."token" <> '' ORDER BY t."token", u."updated_at" DESC`,
    );
    // Recipient ids of users that no longer exist are dropped.
    await queryRunner.query(
      `INSERT INTO "notification_target_users" ("notification_id", "user_id") SELECT DISTINCT n."id", u."id" FROM "notifications" n CROSS JOIN LATERAL ${elements('jsonb', 'n."to_user"')} AS r("user_id") JOIN "users" u ON u."id"::text = r."user_id"`,
    );
    await queryRunner.query(
      `INSERT INTO "notification_target_roles" ("notification_id", "role") SELECT DISTINCT n."id", r."role"::"public"."users_role_enum" FROM "notifications" n CROSS JOIN LATERAL ${elements('jsonb', 'n."to_role"')} AS r("role") WHERE r."role" IN ('super-admin', 'admin', 'user')`,
    );
    // The old columns hold wall-clock time without a zone: read in the session time zone. A code lives ten minutes.
    await queryRunner.query(
      `INSERT INTO "password_reset_codes" ("user_id", "code_hash", "expires_at", "verified") SELECT "id", "password_reset_code", "password_reset_code_expires_at", COALESCE("password_reset_code_verified", false) FROM "users" WHERE "password_reset_code" IS NOT NULL AND "password_reset_code_expires_at" IS NOT NULL`,
    );
    // The request list holds ISO strings (UTC), written by JSON.stringify.
    await queryRunner.query(
      `INSERT INTO "password_reset_requests" ("user_id", "requested_at") SELECT u."id", r."at"::timestamptz FROM "users" u CROSS JOIN LATERAL ${elements('json', 'u."reset_code_requests"')} AS r("at") WHERE r."at" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'`,
    );

    await queryRunner.query(
      `ALTER TABLE "users" DROP COLUMN "password_reset_code"`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" DROP COLUMN "password_reset_code_expires_at"`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" DROP COLUMN "password_reset_code_verified"`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" DROP COLUMN "last_reset_code_sent_at"`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" DROP COLUMN "reset_code_requests"`,
    );
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "fcm_tokens"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "refresh_token"`);
    await queryRunner.query(
      `ALTER TABLE "users" DROP COLUMN "refresh_token_expires"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP COLUMN "to_role"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP COLUMN "to_user"`,
    );
    await queryRunner.query(`ALTER TABLE "notifications" DROP COLUMN "status"`);
  }

  // Puts the data back into the columns. Read state stays in notification_reads, and the
  // refresh-token columns come back empty, as they were unused.
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD "status" character varying NOT NULL DEFAULT 'unread'`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD "to_user" jsonb DEFAULT '[]'`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD "to_role" jsonb DEFAULT '[]'`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD "refresh_token_expires" TIMESTAMP`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD "refresh_token" character varying`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD "fcm_tokens" json NOT NULL DEFAULT '[]'`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD "reset_code_requests" json DEFAULT '[]'`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD "last_reset_code_sent_at" TIMESTAMP`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD "password_reset_code_verified" boolean`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD "password_reset_code_expires_at" TIMESTAMP`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD "password_reset_code" character varying`,
    );

    await queryRunner.query(
      `UPDATE "users" u SET "fcm_tokens" = t."tokens" FROM (SELECT "user_id", json_agg("token" ORDER BY "created_at") AS "tokens" FROM "user_fcm_tokens" GROUP BY "user_id") t WHERE t."user_id" = u."id"`,
    );
    await queryRunner.query(
      `UPDATE "notifications" n SET "to_user" = t."ids" FROM (SELECT "notification_id", jsonb_agg("user_id") AS "ids" FROM "notification_target_users" GROUP BY "notification_id") t WHERE t."notification_id" = n."id"`,
    );
    await queryRunner.query(
      `UPDATE "notifications" n SET "to_role" = t."roles" FROM (SELECT "notification_id", jsonb_agg("role") AS "roles" FROM "notification_target_roles" GROUP BY "notification_id") t WHERE t."notification_id" = n."id"`,
    );
    await queryRunner.query(
      `UPDATE "users" u SET "password_reset_code" = c."code_hash", "password_reset_code_expires_at" = c."expires_at", "password_reset_code_verified" = c."verified" FROM "password_reset_codes" c WHERE c."user_id" = u."id"`,
    );
    await queryRunner.query(
      `UPDATE "users" u SET "reset_code_requests" = r."times", "last_reset_code_sent_at" = r."last" FROM (SELECT "user_id", json_agg(to_json("requested_at") ORDER BY "requested_at") AS "times", max("requested_at") AS "last" FROM "password_reset_requests" GROUP BY "user_id") r WHERE r."user_id" = u."id"`,
    );

    await queryRunner.query(
      `ALTER TABLE "notification_target_roles" DROP CONSTRAINT "FK_f076e341443dd1e2597f688ed45"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification_target_users" DROP CONSTRAINT "FK_a221835ee2efdeaa233d9197d2d"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification_target_users" DROP CONSTRAINT "FK_56d746379403e25ae3e2bdeb463"`,
    );
    await queryRunner.query(
      `ALTER TABLE "password_reset_requests" DROP CONSTRAINT "FK_8a8bf5831893c4b0c63f999c2d0"`,
    );
    await queryRunner.query(
      `ALTER TABLE "password_reset_codes" DROP CONSTRAINT "FK_421ca49f5a7b180365035267ca6"`,
    );
    await queryRunner.query(
      `ALTER TABLE "user_fcm_tokens" DROP CONSTRAINT "FK_869ca568c4ec52322f1681b1a3f"`,
    );
    await queryRunner.query(`DROP TABLE "notification_target_roles"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_a221835ee2efdeaa233d9197d2"`,
    );
    await queryRunner.query(`DROP TABLE "notification_target_users"`);
    await queryRunner.query(
      `DROP INDEX "public"."password_reset_requests_user_id_requested_at_idx"`,
    );
    await queryRunner.query(`DROP TABLE "password_reset_requests"`);
    await queryRunner.query(`DROP TABLE "password_reset_codes"`);
    await queryRunner.query(
      `DROP INDEX "public"."user_fcm_tokens_user_id_idx"`,
    );
    await queryRunner.query(`DROP TABLE "user_fcm_tokens"`);
  }
}
