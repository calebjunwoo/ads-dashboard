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

/** Account totals for each of the last 30 days, as this sync saw them. A later sync the same day replaces them. */
export async function saveSnapshots(pool, rows, account, observedOn) {
  const from = new Date(Date.parse(`${observedOn}T00:00:00Z`) - 30 * 86_400_000).toISOString().slice(0, 10);
  const days = new Map();
  for (const r of rows) {
    if (r.date < from || r.date >= observedOn) continue;
    const d = days.get(r.date) ?? { conversions: 0, revenue: 0 };
    d.conversions += Number(r.conversions) || 0; d.revenue += Number(r.revenue) || 0;
    days.set(r.date, d);
  }
  if (!days.size) return;
  const list = [...days];
  await pool.query(
    `INSERT INTO conversion_snapshots (provider, account_id, date, observed_on, conversions, revenue)
     SELECT $1, $2, d, $3, c, v FROM unnest($4::date[], $5::numeric[], $6::numeric[]) AS t(d, c, v)
     ON CONFLICT (provider, account_id, date, observed_on) DO UPDATE SET conversions = EXCLUDED.conversions, revenue = EXCLUDED.revenue`,
    [account.provider, account.accountId, observedOn, list.map(([d]) => d), list.map(([, v]) => v.conversions), list.map(([, v]) => v.revenue)],
  );
}

/** Snapshots taken over the 90 days to `asOf`: recent enough to follow a change in the conversion window. */
export async function snapshotsUntil(pool, asOf) {
  const { rows } = await pool.query(
    `SELECT s.provider, s.account_id AS "accountId", to_char(s.date, 'YYYY-MM-DD') AS date, to_char(s.observed_on, 'YYYY-MM-DD') AS "observedOn",
            s.conversions::float8 AS conversions, s.revenue::float8 AS revenue
     FROM conversion_snapshots s JOIN ad_accounts a ON a.provider = s.provider AND a.account_id = s.account_id AND a.enabled
     WHERE s.observed_on > $1::date - 90 AND s.observed_on <= $1`, [asOf]);
  return rows;
}

/** Adds an upload to the stored outcomes. A date and campaign that is already there is replaced, so files can overlap. */
export async function saveOutcomes(pool, rows, userId) {
  for (let i = 0; i < rows.length; i += BATCH) {
    const b = rows.slice(i, i + BATCH);
    await pool.query(
      `INSERT INTO campaign_outcomes (date, campaign, conversions, qualified, customers, uploaded_by)
       SELECT d, c, n, q, k, $1 FROM unnest($2::date[], $3::text[], $4::numeric[], $5::numeric[], $6::numeric[]) AS t(d, c, n, q, k)
       ON CONFLICT (date, campaign) DO UPDATE SET conversions = EXCLUDED.conversions, qualified = EXCLUDED.qualified,
         customers = EXCLUDED.customers, uploaded_by = EXCLUDED.uploaded_by, uploaded_at = now()`,
      [userId, b.map(r => r.date), b.map(r => r.campaign), b.map(r => r.conversions), b.map(r => r.qualified), b.map(r => r.customers)],
    );
  }
}

export async function outcomesBetween(pool, start, end) {
  const { rows } = await pool.query(
    `SELECT to_char(date, 'YYYY-MM-DD') AS date, campaign, conversions::float8 AS conversions, qualified::float8 AS qualified, customers::float8 AS customers
     FROM campaign_outcomes WHERE date BETWEEN $1 AND $2 ORDER BY date, campaign`, [start, end]);
  return rows;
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

export async function saveStoreDays(pool, kind, sourceId, days) {
  for (const d of days) {
    await pool.query(
      `INSERT INTO store_daily (date, kind, source_id, orders, revenue, sessions, currency) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (date, kind, source_id) DO UPDATE SET orders = EXCLUDED.orders, revenue = EXCLUDED.revenue,
         sessions = EXCLUDED.sessions, currency = EXCLUDED.currency, synced_at = now()`,
      [d.date, kind, sourceId, d.orders ?? 0, d.revenue ?? 0, d.sessions ?? 0, d.currency ?? null],
    );
  }
}

export async function saveRates(pool, rates) {
  for (const r of rates) {
    await pool.query(
      `INSERT INTO fx_rates (date, base, quote, rate, source) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (date, base, quote, source) DO UPDATE SET rate = EXCLUDED.rate`,
      [r.date, r.base, r.quote, r.rate, r.source],
    );
  }
}

/** ECB rates from 7 days before `start` (weekends) through `end`, plus every manual rate up to `end`. */
export async function ratesBetween(pool, start, end) {
  const { rows } = await pool.query(
    `SELECT to_char(date, 'YYYY-MM-DD') AS date, base, quote, rate::float8 AS rate, source FROM fx_rates
     WHERE (date BETWEEN $1::date - 7 AND $2) OR (source = 'manual' AND date <= $2) ORDER BY date, base, quote, source`,
    [start, end],
  );
  return rows;
}
