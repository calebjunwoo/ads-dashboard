// What became of the leads and trials the ads brought, from a CRM or billing export.

const COLUMNS = {
  date: ["date", "created", "create date", "created date", "created at", "created_at", "lead date", "trial start", "trial_start", "signup date"],
  campaign: ["campaign", "campaign name", "campaign id", "campaign_name", "campaign_id", "utm_campaign", "utm campaign", "original source campaign"],
  conversions: ["conversions", "leads", "trials", "signups", "sign-ups", "count"],
  qualified: ["qualified", "sql", "sqls", "qualified leads", "sales qualified", "opportunities", "opportunity", "became an sql date", "became a sales qualified lead date"],
  customers: ["customers", "customer", "paid", "won", "closed won", "subscribed", "paying", "became a customer date", "is paying"],
};
const NO = new Set(["", "0", "no", "n", "false", "none", "null", "-", "lost"]);
export const MAX_LINES = 200_000;

export function splitCsv(text) {
  const head = text.slice(0, text.indexOf("\n") < 0 ? text.length : text.indexOf("\n"));
  const sep = [",", ";", "\t"].map(s => [head.split(s).length, s]).sort((a, b) => b[0] - a[0])[0][1];
  const lines = [];
  let cell = "", line = [], quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === sep) { line.push(cell); cell = ""; }
    else if (c === "\n") { line.push(cell.replace(/\r$/, "")); lines.push(line); line = []; cell = ""; }
    else cell += c;
  }
  if (cell !== "" || line.length) { line.push(cell.replace(/\r$/, "")); lines.push(line); }
  return lines;
}

/**
 * Reads either daily totals (a leads or trials column with counts) or one line per lead (no such column;
 * qualified and customers hold yes/no or a date). Only date, campaign and counts are kept; every other
 * column, names and emails included, is dropped here and never stored.
 */
export function parseOutcomes(text) {
  const lines = splitCsv(String(text ?? "").replace(/^\uFEFF/, "").trim());
  if (!lines.length || !lines[0].some(c => c.trim())) throw new Error("The file is empty");
  if (lines.length > MAX_LINES) throw new Error(`Split the file: it has more than ${MAX_LINES.toLocaleString("en")} lines`);
  const header = lines[0].map(h => h.trim());
  const at = {};
  for (const [field, names] of Object.entries(COLUMNS)) at[field] = header.findIndex(h => names.includes(h.toLowerCase()));
  if (at.date < 0 || at.campaign < 0) throw new Error("The first line needs a date column and a campaign column");
  if (at.customers < 0) throw new Error("Add a customers column (or paid, won, closed won)");
  const used = new Set(Object.values(at));
  const perLead = at.conversions < 0;
  const count = (cell, single) => {
    const v = (cell ?? "").trim();
    if (single) return NO.has(v.toLowerCase()) ? 0 : 1;
    if (v === "") return 0;
    const x = Number(v.replace(/,/g, ""));
    return Number.isFinite(x) && x >= 0 ? x : NaN;
  };
  const totals = new Map(), skipped = [];
  lines.slice(1).forEach((cells, i) => {
    const line = i + 2;
    if (cells.every(c => !c.trim())) return;
    const date = (cells[at.date] ?? "").trim().slice(0, 10);
    const campaign = (cells[at.campaign] ?? "").trim().slice(0, 200);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return skipped.push({ line, reason: "The date is not YYYY-MM-DD" });
    if (!campaign) return skipped.push({ line, reason: "No campaign" });
    const conversions = perLead ? 1 : count(cells[at.conversions], false);
    const customers = count(cells[at.customers], perLead);
    const qualified = at.qualified < 0 ? 0 : Math.max(count(cells[at.qualified], perLead), perLead ? customers : 0);
    if ([conversions, customers, qualified].some(Number.isNaN)) return skipped.push({ line, reason: "A count is not a number" });
    if (customers > conversions || qualified > conversions) return skipped.push({ line, reason: `There are more ${customers > conversions ? "customers" : "qualified"} than leads` });
    const key = `${date}|${campaign}`;
    const t = totals.get(key) ?? { date, campaign, conversions: 0, qualified: 0, customers: 0 };
    t.conversions += conversions; t.qualified += qualified; t.customers += customers;
    totals.set(key, t);
  });
  return { rows: [...totals.values()].sort((a, b) => a.date.localeCompare(b.date) || a.campaign.localeCompare(b.campaign)), skipped, ignored: header.filter((h, i) => h && !used.has(i)) };
}
