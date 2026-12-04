import { MigrationInterface, QueryRunner } from 'typeorm';

export class CompanySuspensionGate1796395159305 implements MigrationInterface {
  name = 'CompanySuspensionGate1796395159305';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Suspension is now enforced through companies.active, so users.active keeps only individual deactivation.
    await queryRunner.query(
      `UPDATE "users" u SET "active" = true FROM "companies" c WHERE u."company_id" = c."id" AND c."active" = false AND u."active" = false`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE "users" u SET "active" = false FROM "companies" c WHERE u."company_id" = c."id" AND c."active" = false`,
    );
  }
}
