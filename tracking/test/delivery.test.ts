import { describe, expect, it } from "vitest";
import { DedupStore } from "../src/dedup.js";
import {
  DeadLetterStore,
  type DeliveryDeps,
  deliver,
  replay,
  sendWithRetry,
  type Transport,
} from "../src/delivery.js";
import type { DestinationConfig } from "../src/destinations.js";
import type { TrackingEvent } from "../src/schema.js";

const config: DestinationConfig = {
  metaPixelId: "1",
  metaApiVersion: "v21.0",
  googleCustomerId: "2",
  googleConversionAction: "customers/2/conversionActions/3",
  ga4MeasurementId: "G-X",
  defaultCountry: "US",
};

const event: TrackingEvent = {
  schema_version: 1,
  event_id: "evt_1",
  event_name: "Lead",
  event_time: 1765700000,
  source: "web",
  user: { email: "jane@example.com", gclid: "g1", ga_client_id: "1.2" },
  consent: { ad_storage: "granted", ad_user_data: "granted" },
};

function scripted(statuses: Record<string, number[]>) {
  const calls: { destination: string; key: string }[] = [];
  const transport: Transport = async (req) => {
    calls.push({ destination: req.destination, key: req.idempotencyKey });
    const queue = statuses[req.destination] ?? [200];
    const status = queue.length > 1 ? queue.shift()! : queue[0]!;
    if (status === 0) throw new Error("connection reset");
    return { status };
  };
  return { transport, calls };
}

function deps(transport: Transport): DeliveryDeps & { sleeps: number[] } {
  const sleeps: number[] = [];
  return {
    transport,
    dedup: new DedupStore(":memory:"),
    deadLetters: new DeadLetterStore(":memory:"),
    config,
    policy: { maxAttempts: 4, baseMs: 100, maxMs: 1000 },
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    random: () => 1,
    sleeps,
  };
}

describe("sendWithRetry", () => {
  it("retries 429 and 5xx with growing waits, then succeeds", async () => {
    const { transport } = scripted({ meta: [429, 503, 200] });
    const d = deps(transport);
    const r = await sendWithRetry(
      { destination: "meta", url: "u", body: {}, idempotencyKey: "k" },
      d,
    );
    expect(r).toEqual({ delivered: true, attempts: 3, lastStatus: 200 });
    expect(d.sleeps).toEqual([100, 200]);
  });

  it("does not retry a 400", async () => {
    const { transport, calls } = scripted({ meta: [400] });
    const r = await sendWithRetry(
      { destination: "meta", url: "u", body: {}, idempotencyKey: "k" },
      deps(transport),
    );
    expect(r).toEqual({ delivered: false, attempts: 1, lastStatus: 400 });
    expect(calls).toHaveLength(1);
  });

  it("treats a thrown network error as retryable and caps the wait", async () => {
    const { transport } = scripted({ meta: [0] });
    const d = deps(transport);
    d.policy = { maxAttempts: 6, baseMs: 400, maxMs: 1000 };
    const r = await sendWithRetry(
      { destination: "meta", url: "u", body: {}, idempotencyKey: "k" },
      d,
    );
    expect(r).toEqual({ delivered: false, attempts: 6, lastStatus: 0, error: "network error" });
    expect(d.sleeps).toEqual([400, 800, 1000, 1000, 1000]);
  });
});

describe("deliver", () => {
  it("sends to all three destinations once, with stable idempotency keys", async () => {
    const { transport, calls } = scripted({});
    const report = await deliver(event, deps(transport));
    expect(report.duplicate).toBe(false);
    expect(report.results.map((r) => [r.destination, r.outcome])).toEqual([
      ["meta", "delivered"],
      ["google", "delivered"],
      ["ga4", "delivered"],
    ]);
    expect(calls.map((c) => c.key)).toEqual(["meta:evt_1", "google:evt_1", "ga4:evt_1"]);
  });

  it("drops a duplicate before any request is made", async () => {
    const { transport, calls } = scripted({});
    const d = deps(transport);
    await deliver(event, d);
    const second = await deliver(event, d);
    expect(second).toEqual({ duplicate: true, results: [] });
    expect(calls).toHaveLength(3);
  });

  it("records consent blocks and builder skips without sending", async () => {
    const { transport, calls } = scripted({});
    const report = await deliver(
      {
        ...event,
        event_id: "evt_2",
        user: { email: "jane@example.com" },
        consent: { ad_storage: "granted", ad_user_data: "denied" },
      },
      deps(transport),
    );
    expect(report.results).toEqual([
      { destination: "meta", outcome: "blocked", reason: "ad_user_data denied" },
      { destination: "google", outcome: "blocked", reason: "ad_user_data denied" },
      { destination: "ga4", outcome: "skipped", reason: "no GA4 client id" },
    ]);
    expect(calls).toHaveLength(0);
  });

  it("dead-letters a failing destination without raw personal data, and replay sends it", async () => {
    const failing = scripted({ google: [500] });
    const d = deps(failing.transport);
    const report = await deliver(event, d);
    expect(report.results.find((r) => r.destination === "google")?.outcome).toBe("dead_letter");
    const rows = d.deadLetters.list();
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toMatch(/jane/);

    const healthy = scripted({});
    const result = await replay({ ...d, transport: healthy.transport });
    expect(result).toEqual({ delivered: 1, stillFailing: 0 });
    expect(d.deadLetters.list()).toHaveLength(0);
    expect(healthy.calls[0]?.key).toBe("google:evt_1");
  });
});

describe("destinations that are off", () => {
  it("are skipped without a request", async () => {
    const { deliver, DeadLetterStore } = await import("../src/delivery.js");
    const { DedupStore } = await import("../src/dedup.js");
    const sent: string[] = [];
    const report = await deliver(
      {
        schema_version: 1,
        event_id: "d1",
        event_name: "Lead",
        event_time: 1765700000,
        source: "web",
        user: { email: "a@b.co", ga_client_id: "1.2" },
        consent: { ad_storage: "granted", ad_user_data: "granted" },
      },
      {
        transport: async (r) => {
          sent.push(r.destination);
          return { status: 200 };
        },
        dedup: new DedupStore(),
        deadLetters: new DeadLetterStore(),
        config: {
          metaPixelId: "1",
          metaApiVersion: "v21.0",
          googleCustomerId: "2",
          googleConversionAction: "customers/2/conversionActions/3",
          ga4MeasurementId: "G-X",
          enabled: ["meta"],
        },
        policy: { maxAttempts: 1, baseMs: 1, maxMs: 1 },
        sleep: async () => {},
        random: () => 0,
      },
    );
    expect(sent).toEqual(["meta"]);
    expect(report.results.map((r) => `${r.destination}:${r.outcome}:${r.reason ?? ""}`)).toEqual([
      "meta:delivered:",
      "google:skipped:turned off",
      "ga4:skipped:turned off",
    ]);
  });
});

describe("failure reasons", () => {
  it("keep the transport's error so an operator can see why a request failed", async () => {
    const { deliver, DeadLetterStore } = await import("../src/delivery.js");
    const { DedupStore } = await import("../src/dedup.js");
    const report = await deliver(
      {
        schema_version: 1,
        event_id: "f1",
        event_name: "Lead",
        event_time: 1765700000,
        source: "web",
        user: { email: "a@b.co" },
        consent: { ad_storage: "granted", ad_user_data: "granted" },
      },
      {
        transport: async () => ({ status: 422, error: "google partial failure (code 3)" }),
        dedup: new DedupStore(),
        deadLetters: new DeadLetterStore(),
        config: {
          metaPixelId: "1",
          metaApiVersion: "v21.0",
          googleCustomerId: "2",
          googleConversionAction: "customers/2/conversionActions/3",
          ga4MeasurementId: "G-X",
          enabled: ["google"],
        },
        policy: { maxAttempts: 3, baseMs: 1, maxMs: 1 },
        sleep: async () => {},
        random: () => 0,
      },
    );
    expect(report.results.find((r) => r.destination === "google")).toEqual({
      destination: "google",
      outcome: "dead_letter",
      reason: "status 422: google partial failure (code 3)",
      attempts: 1,
    });
  });
});
