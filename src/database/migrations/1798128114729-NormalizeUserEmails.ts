import { MigrationInterface, QueryRunner } from 'typeorm';

// Account emails are case-insensitive: stored trimmed and lowercased, unique on lower(email).
// Accounts whose emails differ only in case or spaces are never merged or renamed here: the
// migration stops before changing anything, and they are resolved by hand.
export class NormalizeUserEmails1798128114729 implements MigrationInterface {
  name = 'NormalizeUserEmails1798128114729';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const collisions = (await queryRunner.query(
      `SELECT array_agg("id"::text ORDER BY "created_at") AS "ids" FROM "users" WHERE "email" IS NOT NULL GROUP BY lower(btrim("email")) HAVING count(*) > 1`,
    )) as { ids: string[] }[];
    if (collisions.length > 0) {
      // Ids only: the addresses stay out of logs.
      const groups = collisions.map(({ ids }) => ids.join(', ')).join('; ');
      throw new Error(
        `${collisions.length} email address(es) belong to more than one account once case and spaces are ignored (user ids: ${groups}). Change those emails by hand, then migrate again; nothing was changed.`,
      );
    }

    await queryRunner.query(
      `UPDATE "users" SET "email" = lower(btrim("email")) WHERE "email" <> lower(btrim("email"))`,
    );
    await queryRunner.query(
      `UPDATE "verification_codes" SET "new_email" = lower(btrim("new_email")) WHERE "new_email" <> lower(btrim("new_email"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "users_email_lower_idx" ON "users" (lower("email"))`,
    );
  }

  // The original casing is not kept, so it cannot be restored: emails stay lowercased.
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."users_email_lower_idx"`);
  }
}
