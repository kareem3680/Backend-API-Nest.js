import { EntityManager } from 'typeorm';

/**
 * Ends every session of these users inside the caller's transaction: their access tokens and
 * sockets carry the version replaced here, and their refresh tokens are revoked. Returns each
 * user's new version. Users are locked first, then their tokens, both in id order.
 */
export async function endSessions(
  manager: EntityManager,
  userIds: string[],
): Promise<Map<string, number>> {
  if (userIds.length === 0) {
    return new Map();
  }
  await manager.query(
    `SELECT id FROM users WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
    [userIds],
  );
  // Raw SQL, so the account's updated_at does not move.
  const [rows] = (await manager.query(
    `UPDATE users SET session_version = session_version + 1
     WHERE id = ANY($1::uuid[]) RETURNING id, session_version`,
    [userIds],
  )) as [{ id: string; session_version: number }[], number];
  await manager.query(
    `WITH locked AS (
       SELECT id FROM refresh_tokens
       WHERE user_id = ANY($1::text[]) ORDER BY id FOR UPDATE
     )
     UPDATE refresh_tokens SET revoked = true
     WHERE id IN (SELECT id FROM locked)`,
    [userIds],
  );
  return new Map(rows.map((row) => [row.id, row.session_version]));
}
