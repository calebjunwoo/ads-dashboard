// Payments from a billing export. The customer is needed only to tell one person's payments from another's, so it is
// hashed with this install's key while the file is read and the original is dropped.
import { createHmac } from "node:crypto";
import { ideaIn } from "./idea-id-core.mjs";
import { MAX_LINES, splitCsv } from "./outcomes-core.mjs";

const COLUMNS = {
  date: ["date", "paid on", "paid_on", "paid at", "created", "created (utc)", "created date (utc)", "payment date"],
  customer: ["customer", "customer id", "customer_id", "customer email", "email"],
  amount: ["amount", "total", "paid", "gross"],
  refunded: ["refunded", "amount refunded", "refund"],
  currency: ["currency"],
  id: ["id", "payment id", "payment_id", "charge id", "invoice id", "order", "order id"],
  idea: ["idea", "idea id", "idea_id", "idea_id (metadata)", "first idea", "utm_campaign", "utm_campaign (metadata)", "campaign"],
  status: ["status"],
  isNew: ["new customer", "new_customer", "is new"],
};
const PAID = new Set(["", "paid", "succeeded", "complete", "completed", "refunded", "partially refunded", "partially_refunded"]);

export const hashWith = key => value => createHmac("sha256", key).update(String(value).trim().toLowerCase()).digest("hex").slice(0, 32);

/** Reads one line per payment. `hash` turns a customer into its stored form; `currency` fills in for a missing column. */
export function parsePayments(text, { hash, currency: fallback }) {
  const lines = splitCsv(String(text ?? "").replace(/^\uFEFF/, "").trim());
  if (!lines.length || !lines[0].some(c => c.trim())) throw new Error("The file is empty");
  if (lines.length > MAX_LINES) throw new Error(`Split the file: it has more than ${MAX_LINES.toLocaleString("en")} lines`);
  const header = lines[0].map(h => h.trim());
  const at = {};
  for (const [field, names] of Object.entries(COLUMNS)) at[field] = names.map(x => header.findIndex(h => h.toLowerCase() === x)).find(i => i >= 0) ?? -1;
  for (const [field, label] of [["date", "date"], ["customer", "customer"], ["amount", "amount"], ["idea", "idea_id"]]) if (at[field] < 0) throw new Error(`The first line needs a column named ${label}`);
  const used = new Set(Object.values(at));
  const rows = new Map(), skipped = [], seen = new Map();
  lines.slice(1).forEach((cells, i) => {
    if (cells.every(c => !c.trim())) return;
    const line = i + 2, cell = field => (at[field] < 0 ? "" : (cells[at[field]] ?? "").trim());
    const skip = reason => skipped.push({ line, reason });
    const number = v => (v === "" ? 0 : Number(v.replace(/,/g, "")));
    const date = cell("date").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return skip("The date is not YYYY-MM-DD");
    if (!PAID.has(cell("status").toLowerCase())) return skip(`Status "${cell("status")}" is not a payment`);
    if (!cell("customer")) return skip("No customer");
    const amount = number(cell("amount")) - number(cell("refunded"));
    if (cell("amount") === "" || !Number.isFinite(amount)) return skip("The amount is not a number");
    const currency = (cell("currency") || fallback).toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) return skip("The currency is not a three-letter code");
    const customer = hash(cell("customer"));
    // Without an ID, the same line in the same place among its equals is the same payment, so a file can be sent twice.
    let id = cell("id");
    if (!id) { const same = `${date}|${customer}|${amount}|${currency}`, nth = (seen.get(same) ?? 0) + 1; seen.set(same, nth); id = hash(`${same}|${nth}`); }
    const flag = cell("isNew").toLowerCase();
    rows.set(id, { paymentId: id, customer, date, amount, currency, ideaId: ideaIn(cell("idea")), isNew: flag === "" ? null : !["no", "n", "false", "0"].includes(flag) });
  });
  return { rows: [...rows.values()], skipped, ignored: header.filter((h, i) => h && !used.has(i)) };
}
