const BATCH = 500;

/** Insert or replace daily campaign rows. */
export async function saveMetrics(pool, rows) {
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH);
    const values = [];
    const params = [];
    batch.forEach((r, j) => {
      const o = j * 10;
      values.push(`($${o + 1}, $${o + 2}, $${o + 3}, $${o + 4}, $${o + 5}, $${o + 6}, $${o + 7}, $${o + 8}, $${o + 9}, $${o + 10})`);
      params.push(r.date, r.provider, r.accountId, r.campaignId, r.campaignName, r.spend, r.impressions, r.clicks, r.conversions, r.revenue);
    });
    await pool.query(
      `INSERT INTO daily_campaign_metrics
         (date, provider, account_id, campaign_id, campaign_name, spend, impressions, clicks, conversions, revenue)
       VALUES ${values.join(", ")}
       ON CONFLICT (date, provider, account_id, campaign_id) DO UPDATE SET
         campaign_name = EXCLUDED.campaign_name, spend = EXCLUDED.spend, impressions = EXCLUDED.impressions,
         clicks = EXCLUDED.clicks, conversions = EXCLUDED.conversions, revenue = EXCLUDED.revenue, synced_at = now()`,
      params,
    );
  }
}

export async function recordRun(pool, run) {
  await pool.query(
    `INSERT INTO sync_runs (user_id, provider, account_id, status, start_date, end_date, rows, error)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [run.userId, run.provider, run.accountId, run.status, run.startDate, run.endDate, run.rows, run.error],
  );
}

export async function lastSuccessDate(pool, account) {
  const { rows } = await pool.query(
    `SELECT to_char(max(end_date), 'YYYY-MM-DD') AS d FROM sync_runs
     WHERE provider = $1 AND account_id = $2 AND status = 'ok'`,
    [account.provider, account.accountId],
  );
  return rows[0]?.d ?? null;
}
