import { timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { type Context, Hono } from "hono";
import { createCollector } from "./collector.js";
import {
  conversionFromStageChange,
  fromHubspot,
  fromSalesforce,
  type Lead,
  nextStage,
  routeLead,
  type Stage,
  scoreLead,
  verifyHubspotV3,
  verifySalesforce,
} from "./crm.js";
import { type DeliveryDeps, deliver, replay } from "./delivery.js";
import type { Payment, PaymentLedger } from "./payments.js";
import { parseEvent, type TrackingEvent } from "./schema.js";
import {
  fromShopifyOrder,
  fromShopifyRefund,
  fromWooOrder,
  type SentOrderStore,
  type ShopResult,
  verifyShopify,
  verifyWoo,
} from "./shop.js";
import type { StatsStore } from "./stats.js";
import { TAG_JS } from "./tag.js";
import type { Outbox } from "./warehouse.js";

const MAX_BATCH = 100;
const MAX_BROWSER_BATCH = 10;

/** Last known stage per CRM record, so a repeated webhook does not send a second conversion. */
export class LeadStateStore {
  private readonly db: DatabaseSync;
  constructor(path = ":memory:") {
    this.db = new DatabaseSync(path);
    this.db.exec("CREATE TABLE IF NOT EXISTS leads (key TEXT PRIMARY KEY, stage TEXT)");
  }
  get(key: string): Stage | undefined {
    const row = this.db.prepare("SELECT stage FROM leads WHERE key = ?").get(key) as
      | { stage: Stage }
      | undefined;
    return row?.stage;
  }
  set(key: string, stage: Stage): void {
    this.db.prepare("INSERT OR REPLACE INTO leads (key, stage) VALUES (?, ?)").run(key, stage);
  }
}

export type AppDeps = DeliveryDeps & {
  leads: LeadStateStore;
  sentOrders: SentOrderStore;
  payments: PaymentLedger;
  stats: StatsStore;
  /** What /status reports about the setup. Never secrets. */
  status?: { mode: string; destinations: string[] };
  /** Empty turns the endpoint off. */
  hubspotSecret: string;
  salesforceSecret: string;
  /** Empty disables the endpoint. */
  shopifySecret?: string;
  wooSecret?: string;
  /** Ad consent for shop orders that carry no recorded choice. */
  shopDefaultConsent: "granted" | "denied";
  adminToken: string;
  /** Bearer token for server-to-server event posts. */
  ingestToken: string;
  /** Sites whose browsers may post web events directly. */
  allowedOrigins: string[];
  /** Read the client IP from X-Forwarded-For (set when behind a proxy you control). */
  trustProxy: boolean;
  /** Browser events per IP per minute. */
  browserLimitPerMinute: number;
  /** Public base URL HubSpot signs, e.g. https://hooks.example */
  publicUrl: string;
  currency: string;
  routing: Record<string, string> & { default: string };
  /** Page views and product events. Missing turns /v1 and /lite.js off. */
  collect?: {
    writeKeys: Map<string, string>;
    outbox: Outbox;
    /** Request header holding the visitor's country, set by a CDN or proxy you control. */
    countryHeader?: string;
  };
  now: () => number;
  log: (line: string) => void;
};

function tokenMatches(header: string | undefined, token: string): boolean {
  const given = Buffer.from(header?.replace(/^Bearer /, "") ?? "");
  const want = Buffer.from(token);
  return token !== "" && given.length === want.length && timingSafeEqual(given, want);
}

type Ctx = Context;

export function clientIp(c: Ctx, trustProxy: boolean): string | undefined {
  if (trustProxy) {
    const first = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
    if (first) return first;
  }
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)
    ?.incoming;
  return incoming?.socket?.remoteAddress;
}

/** A fixed one-minute window per key. Memory only; a restart clears it. */
export function rateLimiter(limit: number, now: () => number) {
  const windows = new Map<string, { start: number; count: number }>();
  return (key: string): boolean => {
    const t = now();
    const w = windows.get(key);
    if (!w || t - w.start >= 60_000) {
      if (windows.size > 50_000) windows.clear();
      windows.set(key, { start: t, count: 1 });
      return true;
    }
    w.count++;
    return w.count <= limit;
  };
}

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();
  async function track(event: TrackingEvent, d: AppDeps) {
    const report = await deliver(event, d);
    d.stats.record(report, d.now());
    return report;
  }
  /** Every sale this server is sure of. Browser events are not: anyone can post one. */
  function recordPayment(source: Payment["source"], event: TrackingEvent) {
    if (event.event_name !== "Purchase" || event.value === undefined || !event.currency) return;
    deps.payments.record({
      source,
      id: event.event_id,
      customer: event.user.external_id ?? event.user.email ?? event.event_id,
      paidAtMs: event.event_time * 1000,
      amount: event.value,
      currency: event.currency.toUpperCase(),
      ideaId: event.idea_id,
    });
  }
  const allowBrowser = rateLimiter(deps.browserLimitPerMinute, deps.now);
  const origins = new Set(deps.allowedOrigins);

  function cors(c: Ctx): boolean {
    const origin = c.req.header("origin");
    if (!origin || !origins.has(origin)) return false;
    c.header("access-control-allow-origin", origin);
    c.header("vary", "Origin");
    return true;
  }

  app.get("/tag.js", (c) => {
    c.header("content-type", "application/javascript; charset=utf-8");
    c.header("cache-control", "public, max-age=3600");
    return c.body(TAG_JS);
  });

  app.get("/status", (c) => {
    if (!tokenMatches(c.req.header("authorization"), deps.adminToken)) {
      return c.json({ error: "unauthorized" }, 401);
    }
    const inputs = [
      "server",
      deps.shopifySecret && "shopify",
      deps.wooSecret && "woo",
      deps.hubspotSecret && "hubspot",
      deps.salesforceSecret && "salesforce",
      deps.allowedOrigins.length > 0 && "browser",
      deps.collect && "collect",
    ].filter(Boolean);
    return c.json({
      mode: deps.status?.mode ?? "mock",
      destinations: deps.status?.destinations ?? deps.config.enabled ?? ["meta", "google", "ga4"],
      inputs,
      deadLetters: deps.deadLetters.count(),
      warehouse: deps.collect?.outbox.status() ?? null,
      ...deps.stats.summary(),
    });
  });

  app.get("/health", (c) => c.json({ ok: true, deadLetters: deps.deadLetters.count() }));

  /** The ledger, oldest first. Ask again with the last `seq` until fewer than `limit` come back. */
  app.get("/payments", (c) => {
    if (!tokenMatches(c.req.header("authorization"), deps.adminToken)) {
      return c.json({ error: "unauthorized" }, 401);
    }
    const whole = (name: string, fallback: number) => {
      const v = Number(c.req.query(name) ?? fallback);
      return Number.isInteger(v) && v >= 0 ? v : fallback;
    };
    const limit = Math.min(Math.max(whole("limit", 1000), 1), 5000);
    const payments = deps.payments.after(whole("after", 0), limit);
    return c.json({ limit, last: deps.payments.last(), payments });
  });

  app.options("/events", (c) => {
    if (!cors(c)) return c.body(null, 204);
    c.header("access-control-allow-methods", "POST");
    c.header("access-control-allow-headers", "content-type");
    c.header("access-control-max-age", "600");
    return c.body(null, 204);
  });

  app.post("/events", async (c) => {
    const fromServer = tokenMatches(c.req.header("authorization"), deps.ingestToken);
    const fromBrowser = !fromServer && cors(c);
    if (!fromServer && !fromBrowser) return c.json({ error: "unauthorized" }, 401);
    const ip = fromBrowser ? clientIp(c, deps.trustProxy) : undefined;
    if (fromBrowser && !allowBrowser(ip ?? "unknown")) {
      return c.json({ error: "too many events" }, 429);
    }
    let input: unknown;
    try {
      input = JSON.parse(await c.req.text());
    } catch {
      return c.json({ error: "body is not JSON" }, 400);
    }
    const items = Array.isArray(input) ? input : [input];
    const max = fromBrowser ? MAX_BROWSER_BATCH : MAX_BATCH;
    if (items.length > max) return c.json({ error: `at most ${max} events` }, 413);

    const rejected: { index: number; reason: string }[] = [];
    const results = [];
    for (const [index, item] of items.entries()) {
      const parsed = parseEvent(item);
      if (!parsed.ok) {
        rejected.push({ index, reason: parsed.reason });
        continue;
      }
      if (fromBrowser) {
        if (parsed.event.source !== "web") {
          rejected.push({ index, reason: "source: browsers may only send web events" });
          continue;
        }
        // The browser cannot be trusted to report its own address; take it from the request.
        const ua = c.req.header("user-agent");
        parsed.event.user = { ...parsed.event.user, client_ip: ip };
        if (ua) parsed.event.user.user_agent = ua;
        if (!ip) delete parsed.event.user.client_ip;
      }
      if (fromServer) recordPayment("server", parsed.event);
      const report = await track(parsed.event, deps);
      // Log ids and outcomes only; personal data never reaches the log.
      deps.log(
        JSON.stringify({
          event_id: parsed.event.event_id,
          event_name: parsed.event.event_name,
          duplicate: report.duplicate,
          outcomes: report.results.map((r) => `${r.destination}:${r.outcome}`),
        }),
      );
      results.push({ event_id: parsed.event.event_id, ...report });
    }
    return c.json({ accepted: results.length, rejected, results }, 202);
  });

  async function handleLead(lead: Lead) {
    const key = `${lead.crm}:${lead.crmId}`;
    const previous = deps.leads.get(key) ?? "lead";
    const score = scoreLead(lead);
    const stage = nextStage(lead.stage, score);
    const owner = routeLead(lead, deps.routing);
    let conversion = "none";
    const built = conversionFromStageChange(
      { ...lead, stage },
      previous,
      deps.currency,
      Math.floor(deps.now() / 1000),
    );
    if (built.ok) {
      recordPayment(lead.crm, built.event);
      const report = await track(built.event, deps);
      conversion = report.duplicate ? "duplicate" : "sent";
    }
    deps.leads.set(key, stage);
    deps.log(
      JSON.stringify({ crm: lead.crm, crm_id: lead.crmId, stage, owner, score, conversion }),
    );
    return { owner, score, stage, conversion };
  }

  app.post("/crm/hubspot", async (c) => {
    if (!deps.hubspotSecret) return c.json({ error: "HubSpot is not set up" }, 404);
    const body = await c.req.text();
    const verified = verifyHubspotV3({
      secret: deps.hubspotSecret,
      method: "POST",
      url: `${deps.publicUrl}/crm/hubspot`,
      body,
      signature: c.req.header("x-hubspot-signature-v3") ?? "",
      timestampMs: Number(c.req.header("x-hubspot-request-timestamp")),
      nowMs: deps.now(),
    });
    if (!verified.ok) return c.json({ error: verified.reason }, 401);
    try {
      return c.json(await handleLead(fromHubspot(JSON.parse(body))));
    } catch (e) {
      return c.json({ error: (e as Error).message }, 400);
    }
  });

  app.post("/crm/salesforce", async (c) => {
    if (!deps.salesforceSecret) return c.json({ error: "Salesforce is not set up" }, 404);
    const body = await c.req.text();
    const verified = verifySalesforce({
      secret: deps.salesforceSecret,
      body,
      signature: c.req.header("x-signature") ?? "",
      timestampSec: Number(c.req.header("x-timestamp")),
      nowSec: Math.floor(deps.now() / 1000),
    });
    if (!verified.ok) return c.json({ error: verified.reason }, 401);
    try {
      return c.json(await handleLead(fromSalesforce(JSON.parse(body))));
    } catch (e) {
      return c.json({ error: (e as Error).message }, 400);
    }
  });

  async function handleOrder(shop: "shopify" | "woo", converted: ShopResult) {
    if (!converted.ok) return { ignored: converted.reason };
    const event: TrackingEvent = converted.event;
    recordPayment(shop, event);
    if (!deps.sentOrders.claim(shop, event.event_id)) return { duplicate: true };
    const report = await track(event, deps);
    deps.log(
      JSON.stringify({
        shop,
        order_id: event.event_id,
        duplicate: report.duplicate,
        outcomes: report.results.map((r) => `${r.destination}:${r.outcome}`),
      }),
    );
    const delivered = report.results.filter((r) => r.outcome === "delivered").length;
    return { delivered, duplicate: report.duplicate, results: report.results };
  }

  app.post("/shop/shopify", async (c) => {
    if (!deps.shopifySecret) return c.json({ error: "Shopify is not set up" }, 404);
    const body = await c.req.text();
    const verified = verifyShopify(
      deps.shopifySecret,
      body,
      c.req.header("x-shopify-hmac-sha256") ?? "",
    );
    if (!verified.ok) return c.json({ error: verified.reason }, 401);
    const topic = c.req.header("x-shopify-topic") ?? "";
    // Anything but 2xx makes Shopify retry, so ignored webhooks still get 200.
    if (topic !== "orders/paid" && topic !== "refunds/create")
      return c.json({ ignored: `topic ${topic || "missing"}` });
    let order: unknown;
    try {
      order = JSON.parse(body);
    } catch {
      return c.json({ error: "body is not JSON" }, 400);
    }
    if (topic === "refunds/create") {
      const r = fromShopifyRefund(order);
      if (!r.ok) return c.json({ ignored: r.reason });
      const refund = deps.payments.refund(r.refund);
      deps.log(JSON.stringify({ shop: "shopify", refund_id: r.refund.id, refund }));
      return c.json({ refund });
    }
    return c.json(
      await handleOrder(
        "shopify",
        fromShopifyOrder(order, { defaultConsent: deps.shopDefaultConsent }),
      ),
    );
  });

  app.post("/shop/woo", async (c) => {
    if (!deps.wooSecret) return c.json({ error: "WooCommerce is not set up" }, 404);
    const body = await c.req.text();
    // WooCommerce sends "webhook_id=<n>" when a webhook is saved. Nothing is done with it.
    if (/^webhook_id=\d+$/.test(body)) return c.json({ ok: "ping" });
    const verified = verifyWoo(deps.wooSecret, body, c.req.header("x-wc-webhook-signature") ?? "");
    if (!verified.ok) return c.json({ error: verified.reason }, 401);
    let order: unknown;
    try {
      order = JSON.parse(body);
    } catch {
      return c.json({ error: "body is not JSON" }, 400);
    }
    return c.json(
      await handleOrder("woo", fromWooOrder(order, { defaultConsent: deps.shopDefaultConsent })),
    );
  });

  const collectDeps = deps.collect;
  if (collectDeps) {
    const { outbox, writeKeys, countryHeader } = collectDeps;
    app.route(
      "/",
      createCollector({
        writeKeys,
        allowedOrigins: deps.allowedOrigins,
        store: (rows) => outbox.add(rows),
        allow: rateLimiter(deps.browserLimitPerMinute, deps.now),
        clientIp: (c) => clientIp(c, deps.trustProxy),
        country: (c) => (countryHeader ? c.req.header(countryHeader)?.toUpperCase() : undefined),
        defaultCountry: deps.config.defaultCountry,
        now: deps.now,
        log: deps.log,
        onConversion: async (event, c) => {
          if (c.req.header("origin")) {
            const ip = clientIp(c, deps.trustProxy);
            const ua = c.req.header("user-agent");
            if (ip) event.user.client_ip = ip;
            if (ua) event.user.user_agent = ua;
          }
          const report = await track(event, deps);
          deps.log(
            JSON.stringify({
              event_id: event.event_id,
              event_name: event.event_name,
              duplicate: report.duplicate,
              outcomes: report.results.map((r) => `${r.destination}:${r.outcome}`),
            }),
          );
        },
      }),
    );
  }

  app.post("/replay", async (c) => {
    if (!tokenMatches(c.req.header("authorization"), deps.adminToken)) {
      return c.json({ error: "unauthorized" }, 401);
    }
    return c.json(await replay(deps));
  });

  return app;
}
