const BATCH = 1000;
const batches = function* (rows) { for (let i = 0; i < rows.length; i += BATCH) yield rows.slice(i, i + BATCH); };

/** Replaces an account's single-ad spend for the days pulled, and what is known about each ad. All or nothing. */
export async function saveAdDetail(pool, account, range, rows) {
  const ads = new Map(), days = new Map();
  for (const r of rows) {
    if (!(ads.get(r.adId)?.date > r.date)) ads.set(r.adId, r); // the latest day has the current name
    const k = `${r.date}|${r.adId}`;
    days.set(k, { date: r.date, adId: r.adId, spend: (days.get(k)?.spend ?? 0) + r.spend });
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Deleted first, so an ad the platform no longer reports does not keep its old spend.
    await client.query("DELETE FROM daily_ad_spend WHERE provider = $1 AND account_id = $2 AND date BETWEEN $3 AND $4", [account.provider, account.accountId, range.startDate, range.endDate]);
    for (const b of batches([...ads.values()])) {
      const col = f => b.map(r => r[f]);
      await client.query(
        `INSERT INTO ads (provider, account_id, ad_id, kind, campaign_id, campaign_name, name, idea_id, name_id, link_id, status)
         SELECT $1, $2, t.* FROM unnest($3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[], $10::text[], $11::text[]) AS t
         ON CONFLICT (provider, account_id, ad_id) DO UPDATE SET campaign_id = EXCLUDED.campaign_id, campaign_name = EXCLUDED.campaign_name, name = EXCLUDED.name,
           idea_id = EXCLUDED.idea_id, name_id = EXCLUDED.name_id, link_id = EXCLUDED.link_id, status = EXCLUDED.status, seen_at = now()`,
        [account.provider, account.accountId, col("adId"), col("kind"), col("campaignId"), col("campaignName"), col("name"), col("ideaId"), col("nameId"), col("linkId"), col("status")]);
    }
    for (const b of batches([...days.values()])) {
      await client.query(
        `INSERT INTO daily_ad_spend (date, provider, account_id, ad_id, spend) SELECT d, $1, $2, a, s FROM unnest($3::date[], $4::text[], $5::numeric[]) AS t(d, a, s)`,
        [account.provider, account.accountId, b.map(r => r.date), b.map(r => r.adId), b.map(r => r.spend)]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}

export async function adsBetween(pool, start, end) {
  const { rows } = await pool.query(
    `SELECT to_char(d.date, 'YYYY-MM-DD') AS date, d.provider, d.account_id AS "accountId", d.ad_id AS "adId", a.campaign_id AS "campaignId", a.campaign_name AS "campaignName",
            a.name, a.idea_id AS "ideaId", a.name_id AS "nameId", a.link_id AS "linkId", a.status, d.spend::float8 AS spend
     FROM daily_ad_spend d JOIN ads a USING (provider, account_id, ad_id) JOIN ad_accounts x ON x.provider = d.provider AND x.account_id = d.account_id AND x.enabled
     WHERE d.date BETWEEN $1 AND $2`, [start, end]);
  return rows;
}

export async function savePayments(pool, source, rows) {
  for (const b of batches(rows)) {
    await pool.query(
      `INSERT INTO payments (source, payment_id, customer, paid_on, amount, currency, idea_id, is_new, seq)
       SELECT $1, t.* FROM unnest($2::text[], $3::text[], $4::date[], $5::numeric[], $6::text[], $7::text[], $8::boolean[], $9::bigint[]) AS t
       ON CONFLICT (source, payment_id) DO UPDATE SET customer = EXCLUDED.customer, paid_on = EXCLUDED.paid_on, amount = EXCLUDED.amount,
         currency = EXCLUDED.currency, idea_id = EXCLUDED.idea_id, is_new = EXCLUDED.is_new, seq = EXCLUDED.seq, added_at = now()`,
      [source, b.map(r => r.paymentId), b.map(r => r.customer), b.map(r => r.date), b.map(r => r.amount), b.map(r => r.currency), b.map(r => r.ideaId), b.map(r => r.isNew), b.map(r => r.seq ?? null)]);
  }
}

/** Copies what is new in the tracking server's ledger. `fetchPage(after)` returns { limit, last, payments }. */
export async function pullPayments(pool, fetchPage, toDate) {
  let after = Number((await pool.query("SELECT max(seq) AS s FROM payments WHERE source = 'tracking'")).rows[0].s ?? 0), count = 0;
  for (let page = 0; page < 1000; page++) {
    const { limit, last, payments } = await fetchPage(after);
    if (last < after) { after = 0; await pool.query("UPDATE payments SET seq = NULL WHERE source = 'tracking'"); continue; } // a new disk: start over, keep what we have
    await savePayments(pool, "tracking", payments.map(p => ({ paymentId: p.payment_id, customer: p.customer, date: toDate(p.paid_at), amount: p.amount, currency: p.currency, ideaId: p.idea_id, isNew: null, seq: p.seq })));
    count += payments.length;
    if (payments.length < limit) return count;
    after = payments.at(-1).seq;
  }
  throw new Error("The tracking server's ledger did not end");
}

/** Every payment up to `end`: a customer's first one may be older than the period on the page. */
export async function paymentsUntil(pool, end) {
  const { rows } = await pool.query(
    `SELECT source, customer, to_char(paid_on, 'YYYY-MM-DD') AS date, amount::float8 AS amount, currency, idea_id AS "ideaId", is_new AS "isNew"
     FROM payments WHERE paid_on <= $1 ORDER BY paid_on, payment_id`, [end]);
  return rows;
}

export async function listIdeas(pool) {
  return (await pool.query("SELECT id, name FROM ideas ORDER BY id")).rows;
}
export async function saveIdea(pool, { id, name }, userId) {
  await pool.query("INSERT INTO ideas (id, name, created_by) VALUES ($1, $2, $3) ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name", [id, name, userId]);
}

export async function controlTotals(pool) {
  return (await pool.query(`SELECT to_char(month, 'YYYY-MM-DD') AS month, kind, account_id AS "accountId", amount::float8 AS amount FROM control_totals`)).rows;
}
/** Saves a total someone read off the platform; null removes it. */
export async function saveControlTotal(pool, { month, kind, accountId, amount }, userId) {
  if (amount == null) return void (await pool.query("DELETE FROM control_totals WHERE month = $1 AND kind = $2 AND account_id = $3", [`${month}-01`, kind, accountId]));
  await pool.query(
    `INSERT INTO control_totals (month, kind, account_id, amount, entered_by) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (month, kind, account_id) DO UPDATE SET amount = EXCLUDED.amount, entered_by = EXCLUDED.entered_by, entered_at = now()`, [`${month}-01`, kind, accountId, amount, userId]);
}
