import { MigrationInterface, QueryRunner } from 'typeorm';

// Tokens issued before this column carry no version and count as version 0, the default, so
// nobody is signed out by the deploy.
export class SessionVersion1798214400001 implements MigrationInterface {
  name = 'SessionVersion1798214400001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" ADD "session_version" integer NOT NULL DEFAULT '0'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" DROP COLUMN "session_version"`,
    );
  }
}
