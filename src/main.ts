import { serve } from "@hono/node-server";
import { DedupStore } from "./dedup.js";
import { DeadLetterStore } from "./delivery.js";
import { createApp, LeadStateStore } from "./server.js";
import { createHttpTransport, createMockTransport } from "./transport.js";

const env = process.env;

function required(name: string): string {
  const value = env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const live = env.TRANSPORT === "http";
if (live && !env.META_TEST_EVENT_CODE) {
  // Live mode is for checking requests against the platforms, so Meta events must be test events.
  throw new Error("TRANSPORT=http needs META_TEST_EVENT_CODE");
}

const transport = live
  ? createHttpTransport({
      metaAccessToken: env.META_ACCESS_TOKEN,
      googleDeveloperToken: env.GOOGLE_DEVELOPER_TOKEN,
      googleAccessToken: env.GOOGLE_ACCESS_TOKEN,
      googleLoginCustomerId: env.GOOGLE_LOGIN_CUSTOMER_ID,
      ga4ApiSecret: env.GA4_API_SECRET,
    })
  : createMockTransport({
      failRate: Number(env.MOCK_FAIL_RATE ?? 0.02),
      rateLimitRate: Number(env.MOCK_RATE_LIMIT_RATE ?? 0.02),
    });

const dataDir = env.DATA_DIR ?? ".";
const app = createApp({
  transport,
  dedup: new DedupStore(`${dataDir}/dedup.db`, Number(env.DEDUP_WINDOW_HOURS ?? 48)),
  deadLetters: new DeadLetterStore(`${dataDir}/dead-letters.db`),
  leads: new LeadStateStore(`${dataDir}/leads.db`),
  config: {
    metaPixelId: env.META_PIXEL_ID ?? "000000000000000",
    metaApiVersion: env.META_API_VERSION ?? "v21.0",
    metaTestEventCode: env.META_TEST_EVENT_CODE,
    googleCustomerId: env.GOOGLE_CUSTOMER_ID ?? "0000000000",
    googleConversionAction:
      env.GOOGLE_CONVERSION_ACTION ?? "customers/0000000000/conversionActions/0",
    ga4MeasurementId: env.GA4_MEASUREMENT_ID ?? "G-SAMPLE",
    defaultCountry: env.DEFAULT_COUNTRY ?? "AU",
  },
  policy: { maxAttempts: 5, baseMs: 250, maxMs: 8000 },
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  random: Math.random,
  hubspotSecret: required("HUBSPOT_CLIENT_SECRET"),
  salesforceSecret: required("SALESFORCE_WEBHOOK_SECRET"),
  adminToken: required("ADMIN_TOKEN"),
  publicUrl: env.PUBLIC_URL ?? "http://localhost:3000",
  currency: env.CURRENCY ?? "AUD",
  routing: { default: env.DEFAULT_OWNER ?? "unassigned" },
  now: () => Date.now(),
  log: (line) => console.log(line),
});

const port = Number(env.PORT ?? 3000);
serve({ fetch: app.fetch, port });
console.log(`listening on ${port} (${live ? "live, test events only" : "mock platforms"})`);
