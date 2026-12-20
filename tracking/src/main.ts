import { serve } from "@hono/node-server";
import { loadConfig } from "./config.js";
import { DedupStore } from "./dedup.js";
import { DeadLetterStore } from "./delivery.js";
import { createGoogleTokenProvider } from "./google-auth.js";
import { createApp, LeadStateStore } from "./server.js";
import { SentOrderStore } from "./shop.js";
import { StatsStore } from "./stats.js";
import { createHttpTransport, createMockTransport } from "./transport.js";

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
const app = createApp({
  transport,
  dedup: new DedupStore(`${dir}/dedup.db`, config.dedupWindowHours),
  deadLetters: new DeadLetterStore(`${dir}/dead-letters.db`),
  leads: new LeadStateStore(`${dir}/leads.db`),
  sentOrders: new SentOrderStore(`${dir}/orders.db`),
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

serve({ fetch: app.fetch, port: config.port, hostname: env.HOST ?? "0.0.0.0" });
const on = [
  config.shopifySecret && "Shopify",
  config.wooSecret && "WooCommerce",
  config.hubspotSecret && "HubSpot",
  config.salesforceSecret && "Salesforce",
  config.allowedOrigins.length && `browser (${config.allowedOrigins.join(", ")})`,
].filter(Boolean);
console.log(
  `listening on ${config.port}; mode ${config.mode}; sending to ${config.destinations.join(", ")}; inputs: server${on.length ? `, ${on.join(", ")}` : ""}`,
);
