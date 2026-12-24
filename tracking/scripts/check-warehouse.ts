/**
 * Sends made-up visits, where the right answer is known, through the server into a real Postgres,
 * then compares what the dbt models say with what was sent. Two steps, with dbt between them:
 *   tsx scripts/check-warehouse.ts send    (writes the expected numbers to dbt/target/expected.json)
 *   tsx scripts/check-warehouse.ts compare
 * WAREHOUSE_URL may be a role that can only insert; ADMIN_DATABASE_URL reads the models.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import pg from "pg";
import type { Row } from "../src/collect.js";
import { createCollector } from "../src/collector.js";
import { Outbox, postgresSink } from "../src/warehouse.js";

const EXPECTED = "dbt/target/expected.json";
const DAY = 86_400_000;

function random(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

/** How each kind of arrival looks to the server, and the channel it should end up in. */
const ARRIVALS: { channel: string; query?: string; referrer?: string }[] = [
  { channel: "Paid search", query: "?utm_source=google&utm_medium=cpc&utm_campaign=brand" },
  { channel: "Paid search", query: "?gclid=abc", referrer: "https://www.google.com/" },
  { channel: "Paid social", query: "?utm_source=facebook&utm_medium=paid_social" },
  { channel: "Paid social", query: "?utm_source=ig&utm_medium=cpc&fbclid=x" },
  { channel: "Email", query: "?utm_source=klaviyo&utm_medium=Email" },
  { channel: "Organic search", referrer: "https://www.google.com.au/" },
  { channel: "Organic search", referrer: "https://search.naver.com/search?query=x" },
  { channel: "Organic social", referrer: "https://www.linkedin.com/feed" },
  { channel: "Organic social", referrer: "https://t.co/abc" },
  { channel: "AI assistant", referrer: "https://chatgpt.com/" },
  { channel: "AI assistant", referrer: "https://gemini.google.com/app" },
  { channel: "Email", referrer: "https://mail.google.com/" },
  { channel: "Referral", referrer: "https://blog.example.org/post" },
  { channel: "Direct" },
  { channel: "Direct", referrer: "https://shop.example/cart" },
];

type Tally = Record<string, number>;
const add = (t: Tally, k: string, n = 1) => {
  t[k] = (t[k] ?? 0) + n;
};

async function send() {
  const url = process.env.WAREHOUSE_URL;
  if (!url) throw new Error("Set WAREHOUSE_URL");
  const pool = new pg.Pool({ connectionString: url });
  const real = postgresSink(pool);
  const rand = random(7);
  let writes = 0;
  // The warehouse fails a third of the time, half of those after it has saved the rows.
  const flaky = {
    name: "postgres",
    write: async (rows: Row[]) => {
      writes++;
      const draw = rand();
      if (draw < 0.17) throw new Error("down");
      await real.write(rows);
      if (draw < 0.34) throw new Error("answer lost");
    },
  };
  const outbox = new Outbox(":memory:", flaky);
  let clock = Date.now() - 60 * DAY;
  const app = createCollector({
    writeKeys: new Map([["key-12345", "shop"]]),
    allowedOrigins: [],
    store: (rows) => outbox.add(rows),
    allow: () => true,
    clientIp: () => "203.0.113.9",
    now: () => clock,
    log: () => {},
  });
  let n = 0;
  async function message(type: string, visitor: string, at: number, extra: object, agent?: string) {
    clock = at;
    const skew = Math.round((rand() - 0.5) * 6 * 3_600_000);
    const body = {
      type,
      messageId: `m${n++}`,
      anonymousId: visitor,
      timestamp: new Date(at + skew).toISOString(),
      sentAt: new Date(at + skew).toISOString(),
      ...extra,
    };
    const copies = rand() < 0.2 ? 2 : 1; // the library retried
    for (let i = 0; i < copies; i++) {
      const r = await app.request("/v1/batch", {
        method: "POST",
        headers: { "user-agent": agent ?? "Mozilla/5.0 (Macintosh) Safari" },
        body: JSON.stringify({ writeKey: "key-12345", batch: [body] }),
      });
      if (r.status !== 200) throw new Error(`collector said ${r.status}`);
    }
  }
  const pageAt = (path: string, a: { query?: string; referrer?: string }) => ({
    context: { page: { url: `https://shop.example${path}${a.query ?? ""}`, referrer: a.referrer } },
  });

  const visits: Tally = {};
  const conversions: Tally = {};
  let revenue = 0;
  let duplicateOrders = 0;
  let stitched = 0;
  const start = clock;
  for (let v = 0; v < 600; v++) {
    const visitor = `anon-${v}`;
    let at = start + Math.floor(rand() * 20 * DAY);
    const count = 1 + Math.floor(rand() * 3);
    let credit = "Direct";
    for (let i = 0; i < count; i++) {
      const arrival = ARRIVALS[Math.floor(rand() * ARRIVALS.length)] as (typeof ARRIVALS)[number];
      add(visits, arrival.channel);
      if (arrival.channel !== "Direct") credit = arrival.channel;
      await message("page", visitor, at, pageAt("/", arrival));
      const pages = Math.floor(rand() * 3);
      for (let p = 0; p < pages; p++) {
        at += 60_000 + Math.floor(rand() * 25 * 60_000); // inside the 30-minute gap
        await message("page", visitor, at, pageAt("/p", { referrer: "https://shop.example/" }));
      }
      at += 3 * 3_600_000 + Math.floor(rand() * 2 * DAY);
    }
    if (rand() < 0.3) {
      // Comes back directly, orders, and signs in, so the user ID covers the earlier visits.
      add(visits, "Direct");
      await message("page", visitor, at, pageAt("/checkout", {}));
      await message("identify", visitor, at + 1000, {
        userId: `user-${v}`,
        traits: { email: `u${v}@example.com` },
      });
      const total = 10 + Math.floor(rand() * 9000) / 100;
      const order = {
        event: "Order Completed",
        userId: `user-${v}`,
        properties: { order_id: `o${v}`, total, currency: "AUD" },
      };
      await message("track", visitor, at + 2000, order);
      if (rand() < 0.15) {
        await message("track", visitor, at + 3000, order); // the thank-you page was reloaded
        duplicateOrders++;
      }
      add(conversions, credit);
      revenue += total;
      stitched++;
    }
  }
  for (let b = 0; b < 50; b++) {
    await message("page", `bot-${b}`, start + b * 1000, pageAt("/", {}), "Googlebot/2.1");
  }
  for (let i = 0; i < 1000 && outbox.status().pending > 0; i++) await outbox.flush();
  if (outbox.status().pending) throw new Error("rows are stuck in the outbox");
  await pool.end();
  mkdirSync("dbt/target", { recursive: true });
  const expected = {
    messages: n,
    visits,
    conversions,
    revenue: revenue.toFixed(2),
    buyers: stitched,
  };
  writeFileSync(EXPECTED, JSON.stringify({ expected, duplicateOrders, writes }, null, 2));
  console.log(
    `${n} messages sent, ${writes} writes tried, ${duplicateOrders} orders reported twice`,
  );
}

async function compare() {
  const { expected } = JSON.parse(readFileSync(EXPECTED, "utf8"));
  const db = new pg.Client({ connectionString: process.env.ADMIN_DATABASE_URL });
  await db.connect();
  const schema = process.env.DBT_SCHEMA ?? "analytics";
  const tally = async (sql: string): Promise<Tally> =>
    Object.fromEntries((await db.query(sql)).rows.map((r) => [r.k, Number(r.n)]));
  const one = async (sql: string) => (await db.query(sql)).rows[0].n;
  const got = {
    messages: Number(await one("select count(*) n from tracking.events")),
    visits: await tally(`select channel k, count(*) n from ${schema}.visits group by 1`),
    conversions: await tally(`select channel k, count(*) n from ${schema}.conversions group by 1`),
    revenue: Number(await one(`select sum(value) n from ${schema}.conversions`)).toFixed(2),
    buyers: Number(await one(`select count(distinct visitor_id) n from ${schema}.conversions`)),
  };
  await db.end();
  const sorted = (v: unknown): string =>
    JSON.stringify(v, (_, x) =>
      x && typeof x === "object" ? Object.fromEntries(Object.entries(x).sort()) : x,
    );
  let bad = 0;
  for (const key of Object.keys(expected)) {
    const same = sorted(expected[key]) === sorted(got[key as keyof typeof got]);
    if (!same) bad++;
    console.log(`${same ? "ok  " : "DIFF"} ${key}: sent ${sorted(expected[key])}`);
    if (!same) console.log(`     models say ${sorted(got[key as keyof typeof got])}`);
  }
  if (bad) process.exit(1);
}

await (process.argv[2] === "compare" ? compare() : send());
