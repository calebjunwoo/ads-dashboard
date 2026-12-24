import { createHmac, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

export type Payment = {
  source: "shopify" | "woo" | "hubspot" | "salesforce" | "server";
  /** The order, deal or charge. The same ID is kept once, whichever way it arrives. */
  id: string;
  /** Whatever tells this customer from another. Only a keyed hash of it is stored. */
  customer: string;
  paidAtMs: number;
  amount: number;
  currency: string;
  ideaId?: string;
};

export type LedgerRow = {
  seq: number;
  payment_id: string;
  source: string;
  customer: string;
  paid_at: number;
  amount: number;
  currency: string;
  idea_id: string | null;
};

/**
 * Money received, with the idea that brought the customer, for the dashboard's payback table. It is
 * the company's own bookkeeping: rows stay here and never go to an ad platform, so ad consent does
 * not decide whether an order is counted. The hash key is made on first start and stays on this disk.
 */
export class PaymentLedger {
  private readonly db: DatabaseSync;
  private readonly key: string;

  constructor(path = ":memory:") {
    this.db = new DatabaseSync(path);
    this.db.exec(`CREATE TABLE IF NOT EXISTS payments (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, payment_id TEXT UNIQUE, source TEXT, customer TEXT,
      paid_at INTEGER, amount REAL, currency TEXT, idea_id TEXT);
      CREATE TABLE IF NOT EXISTS meta (name TEXT PRIMARY KEY, value TEXT)`);
    this.db
      .prepare("INSERT OR IGNORE INTO meta (name, value) VALUES ('key', ?)")
      .run(randomBytes(32).toString("hex"));
    const row = this.db.prepare("SELECT value FROM meta WHERE name = 'key'").get();
    this.key = String((row as { value: string }).value);
  }

  /** True when the payment is new. */
  record(p: Payment): boolean {
    const customer = createHmac("sha256", this.key)
      .update(p.customer.trim().toLowerCase())
      .digest("hex")
      .slice(0, 32);
    return this.insert(p.id, p.source, customer, p.paidAtMs, p.amount, p.currency, p.ideaId);
  }

  /** A refund is a negative payment by the same customer. Unknown when the order was never seen. */
  refund(r: {
    id: string;
    orderId: string;
    atMs: number;
    amount: number;
    currency: string;
  }): "recorded" | "duplicate" | "unknown order" | "other currency" {
    const order = this.db.prepare("SELECT * FROM payments WHERE payment_id = ?").get(r.orderId) as
      | LedgerRow
      | undefined;
    if (!order) return "unknown order";
    if (order.currency !== r.currency) return "other currency";
    const added = this.insert(
      `refund:${r.id}`,
      order.source,
      order.customer,
      r.atMs,
      -r.amount,
      r.currency,
      order.idea_id ?? undefined,
    );
    return added ? "recorded" : "duplicate";
  }

  private insert(
    id: string,
    source: string,
    customer: string,
    paidAt: number,
    amount: number,
    currency: string,
    ideaId?: string,
  ): boolean {
    const r = this.db
      .prepare(
        `INSERT OR IGNORE INTO payments (payment_id, source, customer, paid_at, amount, currency, idea_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, source, customer, paidAt, amount, currency, ideaId ?? null);
    return Number(r.changes) === 1;
  }

  /** The newest row's number. Lower than a reader remembers means this disk was replaced. */
  last(): number {
    const row = this.db.prepare("SELECT MAX(seq) AS seq FROM payments").get();
    return Number((row as { seq: number | null }).seq ?? 0);
  }

  after(seq: number, limit: number): LedgerRow[] {
    return this.db
      .prepare("SELECT * FROM payments WHERE seq > ? ORDER BY seq LIMIT ?")
      .all(seq, limit) as unknown as LedgerRow[];
  }
}
