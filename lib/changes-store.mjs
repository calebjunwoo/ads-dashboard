import { randomUUID } from "node:crypto";
import { canMove } from "./changes-core.mjs";

export async function createBatch(pool, userId, items, { currency, gain, note = null }) {
  const batch = randomUUID();
  for (const i of items) {
    await pool.query(
      `INSERT INTO proposed_changes (batch, created_by, provider, account_id, campaign_id, campaign_name, daily_from, daily_to, currency,
         expected_weekly_low, expected_weekly_mid, expected_weekly_high, note)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [batch, userId, i.provider, i.accountId, i.campaignId, i.campaignName.slice(0, 200), i.from, i.to, currency, gain?.low ?? null, gain?.mid ?? null, gain?.high ?? null, note],
    );
  }
  return batch;
}

export async function listChanges(pool, limit = 200) {
  const { rows } = await pool.query("SELECT * FROM proposed_changes ORDER BY created_at DESC, id LIMIT $1", [limit]);
  return rows;
}

/** Moves one change forward and records who decided. Rejects moves out of order. */
export async function setStatus(pool, id, status, userId) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query("SELECT status FROM proposed_changes WHERE id = $1 FOR UPDATE", [id]);
    if (!rows[0]) throw new Error("No such change");
    if (!canMove(rows[0].status, status)) throw new Error(`Cannot move a change from ${rows[0].status} to ${status}`);
    const updated = await client.query(
      "UPDATE proposed_changes SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1 RETURNING *",
      [id, status, userId],
    );
    await client.query("COMMIT");
    return updated.rows[0];
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
