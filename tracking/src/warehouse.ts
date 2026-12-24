import { createHash, createSign } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { Row } from "./collect.js";

/** Writes rows, or throws. Writing the same rows twice must be harmless. */
export type Sink = { name: string; write: (rows: Row[]) => Promise<void> };

type Queryable = { query: (sql: string, values: unknown[]) => Promise<unknown> };

const COLUMNS = [
  "message_id text",
  "type text",
  "event text",
  "user_id text",
  "anonymous_id text",
  "occurred_at timestamptz",
  "received_at timestamptz",
  "source text",
  "country text",
  "device text",
  "ad_consent boolean",
  "context jsonb",
  "properties jsonb",
  "traits jsonb",
];

/** One insert per batch. `on conflict do nothing` with no target needs only the INSERT privilege. */
export function postgresSink(db: Queryable, table = "tracking.events"): Sink {
  if (!/^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)?$/.test(table)) {
    throw new Error("WAREHOUSE_TABLE must be table or schema.table");
  }
  const names = COLUMNS.map((c) => c.split(" ")[0]).join(", ");
  const sql = `insert into ${table} (${names})
    select ${names} from jsonb_to_recordset($1::jsonb) as r(${COLUMNS.join(", ")})
    on conflict do nothing`;
  return {
    name: "postgres",
    write: async (rows) => {
      if (rows.length) await db.query(sql, [JSON.stringify(rows)]);
    },
  };
}

/** The two fields used from a Google service account key file. */
export type ServiceAccount = { issuer: string; privateKey: string };

export function parseServiceAccount(json: string): ServiceAccount {
  let key: Record<string, unknown>;
  try {
    key = JSON.parse(json);
  } catch {
    throw new Error("BIGQUERY_KEY is not JSON");
  }
  const { client_email: issuer, private_key: privateKey } = key;
  if (typeof issuer !== "string" || typeof privateKey !== "string") {
    throw new Error("BIGQUERY_KEY must be a service account key file");
  }
  return { issuer, privateKey };
}

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

function serviceAccountToken(account: ServiceAccount, fetchFn: FetchFn, now: () => number) {
  let token = "";
  let expiresAt = 0;
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  return async (): Promise<string> => {
    if (token && now() < expiresAt) return token;
    const iat = Math.floor(now() / 1000);
    const claims = {
      iss: account.issuer,
      scope: "https://www.googleapis.com/auth/bigquery",
      aud: "https://oauth2.googleapis.com/token",
      iat,
      exp: iat + 3600,
    };
    const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64(claims)}`;
    const signature = createSign("RSA-SHA256").update(unsigned).sign(account.privateKey);
    const res = await fetchFn("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: `${unsigned}.${signature.toString("base64url")}`,
      }).toString(),
    });
    const data = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!res.ok || !data.access_token) throw new Error(`BigQuery sign-in failed: ${res.status}`);
    token = data.access_token;
    expiresAt = now() + (data.expires_in ?? 3600) * 1000 - 60_000;
    return token;
  };
}

export type BigQueryOptions = {
  project: string;
  /** dataset.table */
  table: string;
  location: string;
  account: ServiceAccount;
  fetchFn?: FetchFn;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

type Job = { status?: { state?: string; errorResult?: { reason?: string } } };

/**
 * Batch load jobs: free, and they work in a BigQuery sandbox with no billing account, where
 * streaming does not. The job ID comes from the rows, so a retry after a lost response finds the
 * first job instead of loading the rows again.
 */
export function bigQuerySink(o: BigQueryOptions): Sink {
  const [dataset, table] = o.table.split(".");
  if (!dataset || !table) throw new Error("WAREHOUSE_TABLE must be dataset.table for BigQuery");
  const fetchFn = o.fetchFn ?? fetch;
  const token = serviceAccountToken(o.account, fetchFn, o.now ?? Date.now);
  const sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const api = "https://bigquery.googleapis.com";

  async function finished(jobId: string): Promise<Job> {
    for (let i = 0; i < 60; i++) {
      const res = await fetchFn(
        `${api}/bigquery/v2/projects/${o.project}/jobs/${jobId}?location=${o.location}`,
        { headers: { authorization: `Bearer ${await token()}` } },
      );
      if (!res.ok) throw new Error(`BigQuery job lookup: ${res.status}`);
      const job = (await res.json()) as Job;
      if (job.status?.state === "DONE") return job;
      await sleep(1000);
    }
    throw new Error("BigQuery load is still running");
  }

  return {
    name: "bigquery",
    write: async (rows) => {
      if (!rows.length) return;
      const ids = rows.map((r) => r.message_id).join("\n");
      const digest = createHash("sha256").update(ids).digest("hex").slice(0, 40);
      const data = rows.map((r) => JSON.stringify(r)).join("\n");
      let reason = "too many failed tries";
      // A failed job keeps its ID forever, so each new try at the same rows takes the next one.
      for (let attempt = 0; attempt < 20; attempt++) {
        const jobId = `events_${digest}_${attempt}`;
        const job = {
          jobReference: { projectId: o.project, jobId, location: o.location },
          configuration: {
            load: {
              destinationTable: { projectId: o.project, datasetId: dataset, tableId: table },
              sourceFormat: "NEWLINE_DELIMITED_JSON",
              writeDisposition: "WRITE_APPEND",
              createDisposition: "CREATE_NEVER",
            },
          },
        };
        const part = (type: string, body: string) =>
          `--${digest}\r\ncontent-type: ${type}\r\n\r\n${body}\r\n`;
        const res = await fetchFn(
          `${api}/upload/bigquery/v2/projects/${o.project}/jobs?uploadType=multipart`,
          {
            method: "POST",
            headers: {
              authorization: `Bearer ${await token()}`,
              "content-type": `multipart/related; boundary=${digest}`,
            },
            body: `${part("application/json; charset=UTF-8", JSON.stringify(job))}${part("application/octet-stream", data)}--${digest}--`,
          },
        );
        const existed = res.status === 409;
        if (!res.ok && !existed) throw new Error(`BigQuery load: ${res.status}`);
        const failed = (await finished(jobId)).status?.errorResult;
        if (!failed) return;
        reason = failed.reason ?? "unknown";
        if (!existed) break;
      }
      throw new Error(`BigQuery load failed: ${reason}`);
    },
  };
}

/**
 * Rows wait on disk until the warehouse has them. A request is answered once its rows are here,
 * so a slow or broken warehouse costs the sender nothing and loses nothing.
 */
export class Outbox {
  private readonly db: DatabaseSync;
  private readonly sink: Sink;
  private readonly now: () => number;
  private readonly batch: number;
  private running: Promise<number> | null = null;
  private lastWriteAt: string | null = null;
  private lastError: string | null = null;

  constructor(path: string, sink: Sink, now: () => number = Date.now, batch = 500) {
    this.sink = sink;
    this.now = now;
    this.batch = batch;
    this.db = new DatabaseSync(path);
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, row TEXT)",
    );
  }

  add(rows: Row[]): void {
    const insert = this.db.prepare("INSERT INTO outbox (row) VALUES (?)");
    this.db.exec("BEGIN");
    try {
      for (const row of rows) insert.run(JSON.stringify(row));
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  /** Move everything waiting to the warehouse, oldest first. Returns rows written. */
  flush(): Promise<number> {
    this.running ??= this.drain().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async drain(): Promise<number> {
    let written = 0;
    for (;;) {
      const waiting = this.db
        .prepare("SELECT id, row FROM outbox ORDER BY id LIMIT ?")
        .all(this.batch) as { id: number; row: string }[];
      const last = waiting.at(-1);
      if (!last) return written;
      try {
        await this.sink.write(waiting.map((w) => JSON.parse(w.row) as Row));
      } catch (e) {
        // Database messages can quote row values, so only the code is kept.
        const err = e as Error & { code?: string };
        this.lastError = err.code ?? (this.sink.name === "bigquery" ? err.message : err.name);
        return written;
      }
      this.db.prepare("DELETE FROM outbox WHERE id <= ?").run(last.id);
      written += waiting.length;
      this.lastWriteAt = new Date(this.now()).toISOString();
      this.lastError = null;
    }
  }

  status() {
    const row = this.db.prepare("SELECT COUNT(*) AS n FROM outbox").get() as { n: number };
    return {
      kind: this.sink.name,
      pending: Number(row.n),
      lastWriteAt: this.lastWriteAt,
      lastError: this.lastError,
    };
  }
}
