import { DatabaseSync } from "node:sqlite";
import { consentDecision, type Destination } from "./consent.js";
import type { DedupStore } from "./dedup.js";
import {
  type BuiltRequest,
  buildGa4,
  buildGoogleEnhanced,
  buildMetaCapi,
  type DestinationConfig,
} from "./destinations.js";
import type { TrackingEvent } from "./schema.js";

export type OutgoingRequest = {
  destination: Destination;
  url: string;
  body: unknown;
  idempotencyKey: string;
};

/** Sends one request. Credentials are the transport's job. Throwing means a network failure. */
export type Transport = (
  req: OutgoingRequest,
) => Promise<{ status: number; retryAfterSec?: number; error?: string }>;

export type RetryPolicy = { maxAttempts: number; baseMs: number; maxMs: number };

export type DeliveryDeps = {
  transport: Transport;
  dedup: DedupStore;
  deadLetters: DeadLetterStore;
  config: DestinationConfig;
  policy: RetryPolicy;
  sleep: (ms: number) => Promise<void>;
  random: () => number;
};

export type DestinationResult = {
  destination: Destination;
  outcome: "delivered" | "blocked" | "skipped" | "dead_letter";
  reason?: string;
  attempts?: number;
};

export type DeliveryReport = { duplicate: boolean; results: DestinationResult[] };

const BUILDERS: [Destination, (e: TrackingEvent, c: DestinationConfig) => BuiltRequest][] = [
  ["meta", buildMetaCapi],
  ["google", buildGoogleEnhanced],
  ["ga4", buildGa4],
];

function retryable(status: number): boolean {
  return status === 0 || status === 429 || status >= 500;
}

/** Send with exponential backoff on 429, 5xx and network errors. 4xx other than 429 is final. */
export async function sendWithRetry(
  req: OutgoingRequest,
  deps: Pick<DeliveryDeps, "transport" | "policy" | "sleep" | "random">,
): Promise<{ delivered: boolean; attempts: number; lastStatus: number; error?: string }> {
  let status = 0;
  let error: string | undefined;
  for (let attempt = 1; attempt <= deps.policy.maxAttempts; attempt++) {
    let retryAfterSec: number | undefined;
    try {
      ({ status, retryAfterSec, error } = await deps.transport(req));
    } catch {
      status = 0;
      error = "network error";
    }
    if (status >= 200 && status < 300)
      return { delivered: true, attempts: attempt, lastStatus: status };
    if (!retryable(status) || attempt === deps.policy.maxAttempts) {
      return { delivered: false, attempts: attempt, lastStatus: status, error };
    }
    const backoff = Math.min(deps.policy.maxMs, deps.policy.baseMs * 2 ** (attempt - 1));
    const wait =
      retryAfterSec !== undefined
        ? Math.min(deps.policy.maxMs, retryAfterSec * 1000)
        : backoff * (0.5 + 0.5 * deps.random());
    await deps.sleep(wait);
  }
  return { delivered: false, attempts: deps.policy.maxAttempts, lastStatus: status };
}

export async function deliver(event: TrackingEvent, deps: DeliveryDeps): Promise<DeliveryReport> {
  if (deps.dedup.isDuplicate(event.event_id, event.event_name, event.event_time)) {
    return { duplicate: true, results: [] };
  }
  const results: DestinationResult[] = [];
  for (const [destination, build] of BUILDERS) {
    if (deps.config.enabled && !deps.config.enabled.includes(destination)) {
      results.push({ destination, outcome: "skipped", reason: "turned off" });
      continue;
    }
    const decision = consentDecision(event.consent, destination);
    if (!decision.send) {
      results.push({ destination, outcome: "blocked", reason: decision.reason });
      continue;
    }
    const built = build(event, deps.config);
    if (!built.ok) {
      results.push({ destination, outcome: "skipped", reason: built.reason });
      continue;
    }
    const req: OutgoingRequest = {
      destination,
      url: built.url,
      body: built.body,
      idempotencyKey: `${destination}:${event.event_id}`,
    };
    const sent = await sendWithRetry(req, deps);
    if (sent.delivered) {
      results.push({ destination, outcome: "delivered", attempts: sent.attempts });
    } else {
      deps.deadLetters.add(req, sent.lastStatus, sent.attempts);
      results.push({
        destination,
        outcome: "dead_letter",
        reason: sent.error
          ? `status ${sent.lastStatus}: ${sent.error}`
          : `status ${sent.lastStatus}`,
        attempts: sent.attempts,
      });
    }
  }
  return { duplicate: false, results };
}

export type DeadLetter = OutgoingRequest & { id: number; lastStatus: number; attempts: number };

/** Requests that ran out of retries. They hold built (hashed) requests only. */
export class DeadLetterStore {
  private readonly db: DatabaseSync;

  constructor(path = ":memory:") {
    this.db = new DatabaseSync(path);
    this.db.exec(`CREATE TABLE IF NOT EXISTS dead_letters (
      id INTEGER PRIMARY KEY AUTOINCREMENT, destination TEXT, url TEXT, body TEXT,
      idempotency_key TEXT UNIQUE, last_status INTEGER, attempts INTEGER)`);
  }

  add(req: OutgoingRequest, lastStatus: number, attempts: number): void {
    this.db
      .prepare(
        `INSERT INTO dead_letters (destination, url, body, idempotency_key, last_status, attempts)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(idempotency_key) DO UPDATE SET last_status = excluded.last_status,
           attempts = dead_letters.attempts + excluded.attempts`,
      )
      .run(
        req.destination,
        req.url,
        JSON.stringify(req.body),
        req.idempotencyKey,
        lastStatus,
        attempts,
      );
  }

  list(): DeadLetter[] {
    const rows = this.db.prepare("SELECT * FROM dead_letters ORDER BY id").all() as Record<
      string,
      string | number
    >[];
    return rows.map((r) => ({
      id: Number(r.id),
      destination: r.destination as Destination,
      url: String(r.url),
      body: JSON.parse(String(r.body)),
      idempotencyKey: String(r.idempotency_key),
      lastStatus: Number(r.last_status),
      attempts: Number(r.attempts),
    }));
  }

  count(): number {
    const row = this.db.prepare("SELECT COUNT(*) AS n FROM dead_letters").get() as { n: number };
    return Number(row.n);
  }

  remove(id: number): void {
    this.db.prepare("DELETE FROM dead_letters WHERE id = ?").run(id);
  }
}

/** Resend every dead letter once through the retry loop; keep the ones that still fail. */
export async function replay(
  deps: Pick<DeliveryDeps, "transport" | "deadLetters" | "policy" | "sleep" | "random">,
): Promise<{ delivered: number; stillFailing: number }> {
  let delivered = 0;
  let stillFailing = 0;
  for (const row of deps.deadLetters.list()) {
    const { id, lastStatus: _s, attempts: _a, ...req } = row;
    const sent = await sendWithRetry(req, deps);
    if (sent.delivered) {
      deps.deadLetters.remove(id);
      delivered++;
    } else {
      deps.deadLetters.add(req, sent.lastStatus, sent.attempts);
      stillFailing++;
    }
  }
  return { delivered, stillFailing };
}
