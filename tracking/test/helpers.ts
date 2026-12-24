import { DedupStore } from "../src/dedup.js";
import { DeadLetterStore, type Transport } from "../src/delivery.js";
import { PaymentLedger } from "../src/payments.js";
import { type AppDeps, createApp, LeadStateStore } from "../src/server.js";
import { SentOrderStore } from "../src/shop.js";
import { StatsStore } from "../src/stats.js";

export const SECRET = "s3cret";
export const NOW = 1765700000;
export const AUTH = { authorization: "Bearer ingest-token" };

export function setup(statuses: number[] = [200], overrides: Partial<AppDeps> = {}) {
  const logs: string[] = [];
  const sent: string[] = [];
  const bodies: unknown[] = [];
  const transport: Transport = async (req) => {
    sent.push(req.idempotencyKey);
    bodies.push(req.body);
    return { status: statuses.length > 1 ? statuses.shift()! : statuses[0]! };
  };
  const app = createApp({
    transport,
    dedup: new DedupStore(),
    deadLetters: new DeadLetterStore(),
    leads: new LeadStateStore(),
    sentOrders: new SentOrderStore(),
    payments: new PaymentLedger(),
    stats: new StatsStore(),
    config: {
      metaPixelId: "1",
      metaApiVersion: "v21.0",
      googleCustomerId: "2",
      googleConversionAction: "customers/2/conversionActions/3",
      ga4MeasurementId: "G-X",
    },
    policy: { maxAttempts: 2, baseMs: 1, maxMs: 1 },
    sleep: async () => {},
    random: () => 0,
    hubspotSecret: SECRET,
    salesforceSecret: SECRET,
    shopifySecret: SECRET,
    wooSecret: SECRET,
    shopDefaultConsent: "denied",
    adminToken: "admin-token",
    ingestToken: "ingest-token",
    allowedOrigins: ["https://shop.example"],
    trustProxy: true,
    browserLimitPerMinute: 5,
    publicUrl: "https://hooks.example",
    currency: "AUD",
    routing: { "APAC:enterprise": "mina", default: "queue" },
    now: () => NOW * 1000,
    log: (line) => logs.push(line),
    ...overrides,
  });
  return { app, logs, sent, bodies };
}
