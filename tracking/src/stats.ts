import { DatabaseSync } from "node:sqlite";
import type { DeliveryReport } from "./delivery.js";

const KEEP_DAYS = 30;
const COLUMN = {
  delivered: "delivered",
  blocked: "blocked",
  skipped: "skipped",
  dead_letter: "failed",
};

export type DayRow = {
  day: string;
  destination: string;
  delivered: number;
  blocked: number;
  skipped: number;
  failed: number;
};

/** Daily outcome counts per destination, for the dashboard. No event content is stored. */
export class StatsStore {
  private readonly db: DatabaseSync;
  constructor(path = ":memory:") {
    this.db = new DatabaseSync(path);
    this.db.exec(`CREATE TABLE IF NOT EXISTS outcome_days (
      day TEXT, destination TEXT, delivered INTEGER DEFAULT 0, blocked INTEGER DEFAULT 0,
      skipped INTEGER DEFAULT 0, failed INTEGER DEFAULT 0, PRIMARY KEY (day, destination));
    CREATE TABLE IF NOT EXISTS received_days (
      day TEXT PRIMARY KEY, received INTEGER DEFAULT 0, duplicates INTEGER DEFAULT 0);`);
  }

  record(report: DeliveryReport, nowMs: number): void {
    const day = new Date(nowMs).toISOString().slice(0, 10);
    this.db
      .prepare(
        `INSERT INTO received_days (day, received, duplicates) VALUES (?, 1, ?)
         ON CONFLICT(day) DO UPDATE SET received = received + 1, duplicates = duplicates + excluded.duplicates`,
      )
      .run(day, report.duplicate ? 1 : 0);
    for (const r of report.results) {
      const col = COLUMN[r.outcome];
      this.db
        .prepare(
          `INSERT INTO outcome_days (day, destination, ${col}) VALUES (?, ?, 1)
           ON CONFLICT(day, destination) DO UPDATE SET ${col} = ${col} + 1`,
        )
        .run(day, r.destination);
    }
    const cutoff = new Date(nowMs - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
    this.db.prepare("DELETE FROM outcome_days WHERE day < ?").run(cutoff);
    this.db.prepare("DELETE FROM received_days WHERE day < ?").run(cutoff);
  }

  summary(): { received: number; duplicates: number; days: DayRow[] } {
    const totals = this.db
      .prepare(
        "SELECT COALESCE(SUM(received),0) AS r, COALESCE(SUM(duplicates),0) AS d FROM received_days",
      )
      .get() as { r: number; d: number };
    const days = this.db
      .prepare(
        "SELECT day, destination, delivered, blocked, skipped, failed FROM outcome_days ORDER BY day, destination",
      )
      .all() as DayRow[];
    return {
      received: Number(totals.r),
      duplicates: Number(totals.d),
      days: days.map((d) => ({ ...d })),
    };
  }
}
