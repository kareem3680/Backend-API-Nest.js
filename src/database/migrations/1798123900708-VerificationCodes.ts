import { MigrationInterface, QueryRunner } from 'typeorm';

// One code table for every verified account change. Pending reset codes are not carried over:
// they live 10 minutes and must now be verified into a token, so users in the middle of a reset
// ask for a new code. The request history is kept, so throttling continues across the deploy.
export class VerificationCodes1798123900708 implements MigrationInterface {
  name = 'VerificationCodes1798123900708';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."verification_codes_purpose_enum" AS ENUM('password-reset', 'email-change')`,
    );
    await queryRunner.query(
      `CREATE TABLE "verification_codes" ("user_id" uuid NOT NULL, "purpose" "public"."verification_codes_purpose_enum" NOT NULL, "code_hash" character varying, "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "token_hash" character varying, "token_expires_at" TIMESTAMP WITH TIME ZONE, "new_email" character varying, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_e17fc5890f02ed9ad548571a9db" PRIMARY KEY ("user_id", "purpose"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "verification_codes" ADD CONSTRAINT "FK_0a53c41a810420ee446082ce6c6" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(`DROP TABLE "password_reset_codes"`);

    await queryRunner.query(
      `CREATE TYPE "public"."verification_requests_purpose_enum" AS ENUM('password-reset', 'email-change')`,
    );
    await queryRunner.query(
      `ALTER TABLE "password_reset_requests" RENAME TO "verification_requests"`,
    );
    await queryRunner.query(
      `ALTER TABLE "verification_requests" ADD "purpose" "public"."verification_requests_purpose_enum" NOT NULL DEFAULT 'password-reset'`,
    );
    await queryRunner.query(
      `ALTER TABLE "verification_requests" ALTER COLUMN "purpose" DROP DEFAULT`,
    );
    await queryRunner.query(
      `ALTER TABLE "verification_requests" RENAME CONSTRAINT "PK_4aa83fc224280f3c94c3e214d65" TO "PK_c5d405ea25e8abd5b0b096a4f6f"`,
    );
    await queryRunner.query(
      `ALTER TABLE "verification_requests" RENAME CONSTRAINT "FK_8a8bf5831893c4b0c63f999c2d0" TO "FK_44f76cc6635620daadc8229d7db"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."password_reset_requests_user_id_requested_at_idx"`,
    );
    await queryRunner.query(
      `CREATE INDEX "verification_requests_user_id_purpose_requested_at_idx" ON "verification_requests"  ("user_id", "purpose", "requested_at") `,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "public"."verification_requests_user_id_purpose_requested_at_idx"`,
    );
    await queryRunner.query(
      `DELETE FROM "verification_requests" WHERE "purpose" <> 'password-reset'`,
    );
    await queryRunner.query(
      `ALTER TABLE "verification_requests" DROP COLUMN "purpose"`,
    );
    await queryRunner.query(
      `ALTER TABLE "verification_requests" RENAME CONSTRAINT "FK_44f76cc6635620daadc8229d7db" TO "FK_8a8bf5831893c4b0c63f999c2d0"`,
    );
    await queryRunner.query(
      `ALTER TABLE "verification_requests" RENAME CONSTRAINT "PK_c5d405ea25e8abd5b0b096a4f6f" TO "PK_4aa83fc224280f3c94c3e214d65"`,
    );
    await queryRunner.query(
      `ALTER TABLE "verification_requests" RENAME TO "password_reset_requests"`,
    );
    await queryRunner.query(
      `CREATE INDEX "password_reset_requests_user_id_requested_at_idx" ON "password_reset_requests"  ("user_id", "requested_at") `,
    );
    await queryRunner.query(
      `DROP TYPE "public"."verification_requests_purpose_enum"`,
    );

    // Pending codes and tokens are dropped: the old table has no place for tokens.
    await queryRunner.query(
      `CREATE TABLE "password_reset_codes" ("user_id" uuid NOT NULL, "code_hash" character varying NOT NULL, "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "verified" boolean NOT NULL DEFAULT false, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_421ca49f5a7b180365035267ca6" PRIMARY KEY ("user_id"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "password_reset_codes" ADD CONSTRAINT "FK_421ca49f5a7b180365035267ca6" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(`DROP TABLE "verification_codes"`);
    await queryRunner.query(
      `DROP TYPE "public"."verification_codes_purpose_enum"`,
    );
  }
}
