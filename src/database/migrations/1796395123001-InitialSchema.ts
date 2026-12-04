import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialSchema1796395123001 implements MigrationInterface {
  name = 'InitialSchema1796395123001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const tables = ['companies', 'users', 'notifications'];
    const existing = await Promise.all(
      tables.map((table) => queryRunner.hasTable(table)),
    );
    if (existing.every(Boolean)) {
      // Databases created by the former synchronize mode already have this schema.
      return;
    }
    if (existing.some(Boolean)) {
      throw new Error(
        'Partial schema found; reconcile it manually before running migrations.',
      );
    }

    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await queryRunner.query(
      `CREATE TABLE "companies" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "name" character varying(100) NOT NULL, "company_image" character varying, "name_ar" character varying(100) NOT NULL, "name_en" character varying(100) NOT NULL, "email" character varying NOT NULL, "phone" character varying NOT NULL, "whatsapp" character varying NOT NULL, "commercial_register_number" character varying NOT NULL, "country" character varying NOT NULL, "political_manager" character varying NOT NULL, "activity_type" character varying, "legal_data" text, "tax_number" character varying NOT NULL, "legal_entity_name" character varying NOT NULL, "city" character varying NOT NULL, "legal_state" character varying NOT NULL DEFAULT 'active', "active" boolean NOT NULL DEFAULT true, "created_by" uuid, "updated_by" uuid, "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_3dacbb3eb4f095e29372ff8e131" UNIQUE ("name"), CONSTRAINT "UQ_d0af6f5866201d5cb424767744a" UNIQUE ("email"), CONSTRAINT "UQ_c132e754ee4d02005404d4d86d6" UNIQUE ("commercial_register_number"), CONSTRAINT "UQ_a56591595525a3be9cf5fc1c4bb" UNIQUE ("tax_number"), CONSTRAINT "PK_d4bc3e82a314fa9e29f652c2c22" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_3dacbb3eb4f095e29372ff8e13" ON "companies"  ("name") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_a56591595525a3be9cf5fc1c4b" ON "companies"  ("tax_number") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_c132e754ee4d02005404d4d86d" ON "companies"  ("commercial_register_number") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_d0af6f5866201d5cb424767744" ON "companies"  ("email") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."users_role_enum" AS ENUM('super-admin', 'admin', 'user')`,
    );
    await queryRunner.query(
      `CREATE TABLE "users" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "name" character varying(30) NOT NULL, "email" character varying, "profile_image" character varying, "phone" character varying, "password" character varying NOT NULL, "changed_password_at" TIMESTAMP, "password_reset_code" character varying, "password_reset_code_expires_at" TIMESTAMP, "password_reset_code_verified" boolean, "last_reset_code_sent_at" TIMESTAMP, "reset_code_requests" json DEFAULT '[]', "active" boolean NOT NULL DEFAULT true, "role" "public"."users_role_enum" NOT NULL DEFAULT 'user', "position" character varying, "job_id" integer, "hire_date" TIMESTAMP NOT NULL DEFAULT now(), "company_id" uuid, "fcm_tokens" json NOT NULL DEFAULT '[]', "refresh_token" character varying, "refresh_token_expires" TIMESTAMP, "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_97672ac88f789774dd47f7c8be3" UNIQUE ("email"), CONSTRAINT "UQ_9afe3c2cb9a1b9cd3782af33de7" UNIQUE ("company_id", "job_id"), CONSTRAINT "PK_a3ffb1c0c8416b9fc6f907b7433" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_7ae6334059289559722437bcc1" ON "users"  ("company_id") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_97672ac88f789774dd47f7c8be" ON "users"  ("email") `,
    );
    await queryRunner.query(
      `CREATE TABLE "notifications" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "title" character varying(100) NOT NULL, "ref_id" character varying, "message" text NOT NULL, "module" character varying NOT NULL DEFAULT 'system', "importance" character varying NOT NULL DEFAULT 'low', "from_user_id" uuid, "to_role" jsonb DEFAULT '[]', "to_user" jsonb DEFAULT '[]', "status" character varying NOT NULL DEFAULT 'unread', "company_id" uuid, "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_6a72c3c0f683f6462415e653c3a" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_c642fb845de2edcae46635863a" ON "notifications"  ("company_id") `,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD CONSTRAINT "FK_7ae6334059289559722437bcc1c" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" DROP CONSTRAINT "FK_7ae6334059289559722437bcc1c"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_c642fb845de2edcae46635863a"`,
    );
    await queryRunner.query(`DROP TABLE "notifications"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_97672ac88f789774dd47f7c8be"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_7ae6334059289559722437bcc1"`,
    );
    await queryRunner.query(`DROP TABLE "users"`);
    await queryRunner.query(`DROP TYPE "public"."users_role_enum"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_d0af6f5866201d5cb424767744"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_c132e754ee4d02005404d4d86d"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_a56591595525a3be9cf5fc1c4b"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_3dacbb3eb4f095e29372ff8e13"`,
    );
    await queryRunner.query(`DROP TABLE "companies"`);
  }
}
