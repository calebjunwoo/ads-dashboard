import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { collect, type Row } from "../src/collect.js";
import { bigQuerySink, parseServiceAccount, postgresSink } from "../src/warehouse.js";

function row(id: string): Row {
  const r = collect(
    { type: "page", messageId: id, anonymousId: "a" },
    { source: "site", receivedAt: 1_765_700_000_000 },
  );
  if (!r.ok) throw new Error(r.reason);
  return r.row;
}

const { privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

/** Behaves like BigQuery's jobs API: a job ID can be used once, and loads append. */
function fakeBigQuery(opts: { failFirst?: boolean; loseFirstResponse?: boolean } = {}) {
  const jobs = new Map<string, { failed: boolean; rows: string[] }>();
  let lose = opts.loseFirstResponse ?? false;
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const fetchFn = async (url: string, init?: RequestInit) => {
    if (url.includes("oauth2")) return json(200, { access_token: "t", expires_in: 3600 });
    if (url.includes("/upload/")) {
      const parts = String(init?.body).split("\r\n\r\n");
      const id = JSON.parse(parts[1]!.split("\r\n--")[0]!).jobReference.jobId;
      if (jobs.has(id)) return json(409, {});
      const rows = parts[2]!.split("\r\n--")[0]!.split("\n");
      jobs.set(id, { failed: Boolean(opts.failFirst) && jobs.size === 0, rows });
      if (lose) {
        lose = false;
        throw new Error("socket closed");
      }
      return json(200, {});
    }
    const job = jobs.get(/jobs\/([^?]+)/.exec(url)![1]!);
    return json(200, {
      status: { state: "DONE", errorResult: job?.failed ? { reason: "backendError" } : undefined },
    });
  };
  const loaded = () => [...jobs.values()].filter((j) => !j.failed).flatMap((j) => j.rows);
  return { fetchFn, loaded };
}

const options = {
  project: "p",
  table: "tracking.events",
  location: "US",
  account: { issuer: "svc", privateKey },
  sleep: async () => {},
};

describe("BigQuery loads", () => {
  it("loads each row once when the first answer is lost", async () => {
    const bq = fakeBigQuery({ loseFirstResponse: true });
    const sink = bigQuerySink({ ...options, fetchFn: bq.fetchFn });
    const rows = [row("1"), row("2")];
    await expect(sink.write(rows)).rejects.toThrow();
    await sink.write(rows);
    expect(bq.loaded().map((r) => JSON.parse(r).message_id)).toEqual(["1", "2"]);
  });

  it("gets past a job that failed for good", async () => {
    const bq = fakeBigQuery({ failFirst: true });
    const sink = bigQuerySink({ ...options, fetchFn: bq.fetchFn });
    await expect(sink.write([row("1")])).rejects.toThrow("backendError");
    await sink.write([row("1")]);
    expect(bq.loaded()).toHaveLength(1);
  });

  it("checks the key file and the table name", () => {
    expect(() => parseServiceAccount("{}")).toThrow("service account key file");
    expect(() => bigQuerySink({ ...options, table: "events" })).toThrow("dataset.table");
    expect(() => postgresSink({ query: async () => {} }, "events; drop table x")).toThrow();
  });
});
