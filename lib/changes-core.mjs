const NEXT = { proposed: ["approved", "rejected"], approved: ["applied", "rejected"], rejected: [], applied: [] };

export function canMove(from, to) {
  return (NEXT[from] ?? []).includes(to);
}

const cell = v => {
  if (v == null) return "";
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

/** Proposed changes as CSV for a platform bulk-edit sheet or a finance review. */
export function toCsv(rows) {
  const head = ["id", "created_at", "platform", "account_id", "campaign_id", "campaign_name", "daily_budget_from", "daily_budget_to", "change_pct", "currency", "status", "note"];
  const lines = rows.map(r => {
    const from = Number(r.daily_from), to = Number(r.daily_to);
    const pct = from ? Math.round((to / from - 1) * 1000) / 10 : "";
    return [r.id, r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at, r.provider, r.account_id, r.campaign_id, r.campaign_name, from, to, pct, r.currency, r.status, r.note].map(cell).join(",");
  });
  return [head.join(","), ...lines].join("\n");
}
