/**
 * Simulated traffic through the real pipeline, with platform failures injected.
 * Usage: npm run validate -- [conversions] [seed]
 */
import type { Destination } from "../src/consent.js";
import { DedupStore } from "../src/dedup.js";
import {
  DeadLetterStore,
  type DeliveryDeps,
  deliver,
  replay,
  type Transport,
} from "../src/delivery.js";
import { parseEvent } from "../src/schema.js";
import { createMockTransport } from "../src/transport.js";

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Scenario = { name: string; failRate: number; rateLimitRate: number; outage?: Destination };

function run(n: number, seed: number, scenario: Scenario) {
  const random = rng(seed);
  const pick = () => random();
  const sentBodies: string[] = [];
  const perDestination: Record<Destination, Map<string, number>> = {
    meta: new Map(),
    google: new Map(),
    ga4: new Map(),
  };
  const mock = createMockTransport({ ...scenario, random: pick });
  let outageOn = Boolean(scenario.outage);
  const transport: Transport = async (req) => {
    if (outageOn && req.destination === scenario.outage) return { status: 503 };
    const res = await mock(req);
    if (res.status < 300) {
      sentBodies.push(JSON.stringify(req.body));
      const m = perDestination[req.destination];
      m.set(req.idempotencyKey, (m.get(req.idempotencyKey) ?? 0) + 1);
    }
    return res;
  };
  const deps: DeliveryDeps = {
    transport,
    dedup: new DedupStore(),
    deadLetters: new DeadLetterStore(),
    config: {
      metaPixelId: "1",
      metaApiVersion: "v21.0",
      googleCustomerId: "2",
      googleConversionAction: "customers/2/conversionActions/3",
      ga4MeasurementId: "G-SIM",
      defaultCountry: "AU",
    },
    policy: { maxAttempts: 5, baseMs: 1, maxMs: 1 },
    sleep: async () => {},
    random: pick,
  };

  const emails: string[] = [];
  const copies: unknown[] = [];
  let denied = 0;
  const deniedIds = new Set<string>();
  let malformed = 0;
  for (let i = 0; i < n; i++) {
    const email = `buyer${i}.${Math.floor(pick() * 1e6)}@example.com`;
    emails.push(email);
    const consent = pick() < 0.15 ? "denied" : "granted";
    if (consent === "denied") {
      denied++;
      deniedIds.add(`ord_${i}`);
    }
    const event = {
      schema_version: 1,
      event_id: `ord_${i}`,
      event_name: "Purchase",
      event_time: 1765700000 + i * 30,
      source: "web",
      user: {
        email,
        phone: `04${String(10000000 + i).slice(-8)}`,
        gclid: `g${i}`,
        ga_client_id: `${i}.1`,
      },
      consent: { ad_storage: consent, ad_user_data: consent },
      value: Math.round(pick() * 20000) / 100,
      currency: "AUD",
    };
    const r = pick();
    const browser = r < 0.85;
    const server = r >= 0.2;
    if (browser) copies.push(event);
    if (server) copies.push({ ...event, source: "server" });
    if (pick() < 0.03) copies.push({ ...event, source: "server" }); // client retry
    if (pick() < 0.02) {
      copies.push({ ...event, event_id: `bad_${i}`, value: undefined });
      malformed++;
    }
  }
  // Browser and server copies arrive interleaved.
  for (let i = copies.length - 1; i > 0; i--) {
    const j = Math.floor(pick() * (i + 1));
    [copies[i], copies[j]] = [copies[j], copies[i]];
  }
  return (async () => {
    let rejected = 0;
    const outageAt = Math.floor(copies.length * 0.1);
    for (const [k, copy] of copies.entries()) {
      if (outageOn && k === outageAt) outageOn = false;
      const parsed = parseEvent(copy);
      if (!parsed.ok) {
        rejected++;
        continue;
      }
      await deliver(parsed.event, deps);
    }
    const deadBefore = deps.deadLetters.list().length;
    const replayed = await replay(deps);

    const eligibleAds = n - denied;
    const dupes = (d: Destination) => [...perDestination[d].values()].filter((c) => c > 1).length;
    const leaked = sentBodies.some((b) => emails.some((e) => b.includes(e)));
    const deniedReached = (["meta", "google"] as const)
      .flatMap((d) => [...perDestination[d].keys()])
      .filter((key) => deniedIds.has(key.split(":")[1] ?? "")).length;
    return {
      scenario: scenario.name,
      copies: copies.length,
      dupBefore: (copies.length - malformed) / n - 1,
      sentDupes: dupes("meta") + dupes("google") + dupes("ga4"),
      rejected,
      malformed,
      metaDelivered: perDestination.meta.size / eligibleAds,
      googleDelivered: perDestination.google.size / eligibleAds,
      ga4Delivered: perDestination.ga4.size / n,
      deniedReached,
      deadBefore,
      replayed,
      leaked,
    };
  })();
}

const n = Number(process.argv[2] ?? 5000);
const seed = Number(process.argv[3] ?? 1);
const scenarios: Scenario[] = [
  { name: "steady (2% errors, 2% rate limits)", failRate: 0.02, rateLimitRate: 0.02 },
  { name: "rough (10% errors, 10% rate limits)", failRate: 0.1, rateLimitRate: 0.1 },
  {
    name: "Meta down for the first 10% of traffic",
    failRate: 0.02,
    rateLimitRate: 0.02,
    outage: "meta",
  },
];
console.log(`${n} simulated purchases per row, seed ${seed}.\n`);
console.log(
  "| scenario | copies received | extra copies before dedup | duplicates sent | malformed rejected | Meta delivered (after replay) | Google delivered (after replay) | GA4 delivered (after replay) | denied-consent events sent to ads | dead letters | after replay | raw email in any request |",
);
console.log("|---|---|---|---|---|---|---|---|---|---|---|---|");
for (const s of scenarios) {
  const r = await run(n, seed, s);
  const pct = (x: number) => `${(100 * x).toFixed(1)}%`;
  console.log(
    `| ${r.scenario} | ${r.copies} | ${pct(r.dupBefore)} | ${r.sentDupes} | ${r.rejected} of ${r.malformed} | ${pct(r.metaDelivered)} | ${pct(r.googleDelivered)} | ${pct(r.ga4Delivered)} | ${r.deniedReached} | ${r.deadBefore} | ${r.replayed.stillFailing} still failing | ${r.leaked ? "yes" : "no"} |`,
  );
}
