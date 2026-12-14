import { DatabaseSync } from "node:sqlite";

/**
 * Remembers (event_name, event_id) pairs for a window, measured on event time. The browser
 * pixel and the server often send the same conversion; only the first copy goes out.
 */
export class DedupStore {
  private readonly db: DatabaseSync;
  private readonly windowSec: number;

  constructor(path = ":memory:", windowHours = 48) {
    this.db = new DatabaseSync(path);
    this.windowSec = windowHours * 3600;
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS seen (name TEXT, id TEXT, t INTEGER, PRIMARY KEY (name, id))",
    );
  }

  /** True when this pair was seen within the window; otherwise records it and returns false. */
  isDuplicate(eventId: string, eventName: string, eventTime: number): boolean {
    const row = this.db
      .prepare("SELECT t FROM seen WHERE name = ? AND id = ?")
      .get(eventName, eventId) as { t: number } | undefined;
    if (row && Math.abs(eventTime - row.t) <= this.windowSec) return true;
    this.db
      .prepare("INSERT OR REPLACE INTO seen (name, id, t) VALUES (?, ?, ?)")
      .run(eventName, eventId, eventTime);
    return false;
  }

  /** Drop pairs older than the window relative to `now` (seconds). */
  prune(now: number): void {
    this.db.prepare("DELETE FROM seen WHERE t < ?").run(now - this.windowSec);
  }
}
