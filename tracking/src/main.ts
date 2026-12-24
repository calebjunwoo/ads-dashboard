import { serve } from "@hono/node-server";
import pg from "pg";
import { loadConfig } from "./config.js";
import { DedupStore } from "./dedup.js";
import { DeadLetterStore } from "./delivery.js";
import { createGoogleTokenProvider } from "./google-auth.js";
import { PaymentLedger } from "./payments.js";
import { createApp, LeadStateStore } from "./server.js";
import { SentOrderStore } from "./shop.js";
import { StatsStore } from "./stats.js";
import { createHttpTransport, createMockTransport } from "./transport.js";
import { bigQuerySink, Outbox, postgresSink, type Sink } from "./warehouse.js";

const env = process.env;
const config = loadConfig(env);

const transport =
  config.mode === "mock"
    ? createMockTransport(config.mock)
    : createHttpTransport({
        metaAccessToken: env.META_ACCESS_TOKEN,
        googleDeveloperToken: env.GOOGLE_DEVELOPER_TOKEN,
        googleAccessToken: config.destinations.includes("google")
          ? createGoogleTokenProvider({
              clientId: env.GOOGLE_CLIENT_ID ?? "",
              clientSecret: env.GOOGLE_CLIENT_SECRET ?? "",
              refreshToken: env.GOOGLE_REFRESH_TOKEN ?? "",
            })
          : undefined,
        googleLoginCustomerId: env.GOOGLE_LOGIN_CUSTOMER_ID?.replace(/-/g, ""),
        ga4ApiSecret: env.GA4_API_SECRET,
      });

const dir = config.dataDir;

function warehouse(): Sink | null {
  const w = config.collect?.warehouse;
  if (!w) return null;
  if (w.kind === "bigquery") return bigQuerySink(w);
  const pool = new pg.Pool({ connectionString: w.url, max: 2, connectionTimeoutMillis: 10_000 });
  // An idle connection that drops is reopened on the next write.
  pool.on("error", (e) => console.log(JSON.stringify({ warehouse: "connection", error: e.name })));
  return postgresSink(pool, w.table);
}

const sink = warehouse();
const outbox = sink ? new Outbox(`${dir}/outbox.db`, sink) : null;

const app = createApp({
  collect:
    config.collect && outbox
      ? {
          writeKeys: config.collect.writeKeys,
          outbox,
          countryHeader: config.collect.countryHeader,
        }
      : undefined,
  transport,
  dedup: new DedupStore(`${dir}/dedup.db`, config.dedupWindowHours),
  deadLetters: new DeadLetterStore(`${dir}/dead-letters.db`),
  leads: new LeadStateStore(`${dir}/leads.db`),
  sentOrders: new SentOrderStore(`${dir}/orders.db`),
  payments: new PaymentLedger(`${dir}/payments.db`),
  stats: new StatsStore(`${dir}/stats.db`),
  status: { mode: config.mode, destinations: config.destinations },
  config: config.destination,
  policy: { maxAttempts: 5, baseMs: 250, maxMs: 8000 },
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  random: Math.random,
  hubspotSecret: config.hubspotSecret,
  salesforceSecret: config.salesforceSecret,
  shopifySecret: config.shopifySecret,
  wooSecret: config.wooSecret,
  shopDefaultConsent: config.shopDefaultConsent,
  adminToken: config.adminToken,
  ingestToken: config.ingestToken,
  allowedOrigins: config.allowedOrigins,
  trustProxy: config.trustProxy,
  browserLimitPerMinute: config.browserLimitPerMinute,
  publicUrl: config.publicUrl,
  currency: config.currency,
  routing: { default: config.defaultOwner },
  now: () => Date.now(),
  log: (line) => console.log(line),
});

const server = serve({ fetch: app.fetch, port: config.port, hostname: env.HOST ?? "0.0.0.0" });

if (outbox && config.collect) {
  const flush = async () => {
    await outbox.flush();
    const { pending, lastError } = outbox.status();
    if (lastError) console.log(JSON.stringify({ warehouse: "waiting", pending, error: lastError }));
  };
  setInterval(flush, config.collect.flushSeconds * 1000);
  const stop = () => {
    server.close();
    // What does not make it out now is on disk and goes at the next start.
    const limit = new Promise((resolve) => setTimeout(resolve, 5000));
    Promise.race([flush(), limit]).finally(() => process.exit(0));
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

const on = [
  config.shopifySecret && "Shopify",
  config.wooSecret && "WooCommerce",
  config.hubspotSecret && "HubSpot",
  config.salesforceSecret && "Salesforce",
  config.collect && `events into ${config.collect.warehouse.kind}`,
  config.allowedOrigins.length && `browser (${config.allowedOrigins.join(", ")})`,
].filter(Boolean);
console.log(
  `listening on ${config.port}; mode ${config.mode}; sending to ${config.destinations.join(", ")}; inputs: server${on.length ? `, ${on.join(", ")}` : ""}`,
);
