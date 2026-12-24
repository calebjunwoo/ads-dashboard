import type { Destination } from "./consent.js";
import type { DestinationConfig } from "./destinations.js";
import { parseServiceAccount, type ServiceAccount } from "./warehouse.js";

export type SendMode = "mock" | "test" | "live";
type Env = Record<string, string | undefined>;

const ALL: Destination[] = ["meta", "google", "ga4"];
const NEEDS: Record<Destination, string[]> = {
  meta: ["META_PIXEL_ID", "META_ACCESS_TOKEN"],
  google: [
    "GOOGLE_CUSTOMER_ID",
    "GOOGLE_CONVERSION_ACTION",
    "GOOGLE_DEVELOPER_TOKEN",
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "GOOGLE_REFRESH_TOKEN",
  ],
  ga4: ["GA4_MEASUREMENT_ID", "GA4_API_SECRET"],
};

/** Where page views and product events go. Needs at least one write key. */
export type CollectConfig = {
  writeKeys: Map<string, string>;
  countryHeader: string;
  flushSeconds: number;
  warehouse:
    | { kind: "postgres"; url: string; table?: string }
    | {
        kind: "bigquery";
        project: string;
        table: string;
        location: string;
        account: ServiceAccount;
      };
};

export type Config = {
  collect: CollectConfig | null;
  mode: SendMode;
  destinations: Destination[];
  destination: DestinationConfig;
  adminToken: string;
  ingestToken: string;
  allowedOrigins: string[];
  trustProxy: boolean;
  browserLimitPerMinute: number;
  shopifySecret: string;
  wooSecret: string;
  hubspotSecret: string;
  salesforceSecret: string;
  shopDefaultConsent: "granted" | "denied";
  publicUrl: string;
  currency: string;
  defaultOwner: string;
  dedupWindowHours: number;
  dataDir: string;
  port: number;
  mock: { failRate: number; rateLimitRate: number };
};

function number(env: Env, key: string, fallback: number, min: number, max: number): number {
  const raw = env[key];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new Error(`${key} must be a number from ${min} to ${max}`);
  }
  return n;
}

export function origins(raw: string | undefined): string[] {
  if (!raw?.trim()) return [];
  return raw.split(",").map((o) => {
    const origin = o.trim();
    let url: URL | undefined;
    try {
      url = new URL(origin);
    } catch {}
    const local = url?.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
    if (!url || url.origin !== origin || (url.protocol !== "https:" && !local)) {
      throw new Error(
        `ALLOWED_ORIGINS takes bare origins such as https://shop.example (no path, no wildcard): ${origin}`,
      );
    }
    return origin;
  });
}

/** WRITE_KEYS=key:source,key:source. The source name is stored with every event. */
export function writeKeys(raw: string | undefined): Map<string, string> {
  const keys = new Map<string, string>();
  for (const pair of (raw ?? "").split(",").filter((p) => p.trim())) {
    const [key = "", source = "", ...rest] = pair.trim().split(":");
    if (key.length < 8 || !/^[a-z0-9_-]+$/.test(source) || rest.length) {
      throw new Error("WRITE_KEYS takes key:source pairs; keys are at least 8 characters");
    }
    keys.set(key, source);
  }
  return keys;
}

export function loadCollect(env: Env): CollectConfig | null {
  const kind = env.WAREHOUSE || "off";
  const keys = writeKeys(env.WRITE_KEYS);
  if (kind === "off") {
    if (keys.size) throw new Error("WRITE_KEYS is set but WAREHOUSE is off");
    return null;
  }
  if (kind !== "postgres" && kind !== "bigquery") {
    throw new Error("WAREHOUSE must be off, postgres or bigquery");
  }
  const needs =
    kind === "postgres"
      ? ["WAREHOUSE_URL"]
      : ["BIGQUERY_PROJECT", "WAREHOUSE_TABLE", "BIGQUERY_KEY"];
  const missing = ["WRITE_KEYS", ...needs].filter((k) => !env[k]);
  if (missing.length) throw new Error(`WAREHOUSE=${kind} needs: ${missing.join(", ")}`);
  return {
    writeKeys: keys,
    countryHeader: env.COUNTRY_HEADER ?? "",
    // Load jobs into one BigQuery table are limited per day, so those wait longer.
    flushSeconds: number(env, "FLUSH_SECONDS", kind === "postgres" ? 5 : 300, 1, 3600),
    warehouse:
      kind === "postgres"
        ? { kind, url: env.WAREHOUSE_URL as string, table: env.WAREHOUSE_TABLE || undefined }
        : {
            kind,
            project: env.BIGQUERY_PROJECT as string,
            table: env.WAREHOUSE_TABLE as string,
            location: env.BIGQUERY_LOCATION || "US",
            account: parseServiceAccount(env.BIGQUERY_KEY as string),
          },
  };
}

/** Reads and checks every setting at start-up, so a bad install fails before taking traffic. */
export function loadConfig(env: Env): Config {
  const missingTokens = ["ADMIN_TOKEN", "INGEST_TOKEN"].filter((k) => !env[k]);
  if (missingTokens.length) throw new Error(`Set ${missingTokens.join(", ")}`);
  for (const k of ["ADMIN_TOKEN", "INGEST_TOKEN"]) {
    if ((env[k] ?? "").length < 16) throw new Error(`${k} must be at least 16 characters`);
  }

  const mode = (env.SEND_MODE ?? "mock") as SendMode;
  if (!["mock", "test", "live"].includes(mode)) {
    throw new Error("SEND_MODE must be mock, test or live");
  }

  const destinations = (env.DESTINATIONS ?? ALL.join(","))
    .split(",")
    .map((d) => d.trim())
    .filter(Boolean) as Destination[];
  for (const d of destinations) {
    if (!ALL.includes(d)) throw new Error(`Unknown destination: ${d} (use meta, google, ga4)`);
  }

  if (mode !== "mock") {
    const missing = destinations.flatMap((d) => NEEDS[d]).filter((k) => !env[k]);
    if (mode === "test" && destinations.includes("meta") && !env.META_TEST_EVENT_CODE) {
      missing.push("META_TEST_EVENT_CODE");
    }
    if (missing.length) throw new Error(`SEND_MODE=${mode} needs: ${missing.join(", ")}`);
    if (mode === "live" && env.META_TEST_EVENT_CODE) {
      throw new Error(
        "SEND_MODE=live: remove META_TEST_EVENT_CODE, or Meta files real conversions as test events",
      );
    }
  }

  const on = (d: Destination) => destinations.includes(d);
  const consent = env.SHOP_DEFAULT_CONSENT ?? "denied";
  if (consent !== "granted" && consent !== "denied") {
    throw new Error("SHOP_DEFAULT_CONSENT must be granted or denied");
  }

  return {
    collect: loadCollect(env),
    mode,
    destinations,
    destination: {
      metaPixelId: on("meta") ? (env.META_PIXEL_ID ?? "000000000000000") : "",
      metaApiVersion: env.META_API_VERSION ?? "v21.0",
      metaTestEventCode: mode === "test" ? env.META_TEST_EVENT_CODE : undefined,
      googleCustomerId: on("google")
        ? (env.GOOGLE_CUSTOMER_ID ?? "0000000000").replace(/-/g, "")
        : "",
      googleConversionAction: on("google")
        ? (env.GOOGLE_CONVERSION_ACTION ?? "customers/0000000000/conversionActions/0")
        : "",
      googleApiVersion: env.GOOGLE_ADS_API_VERSION,
      ga4MeasurementId: on("ga4") ? (env.GA4_MEASUREMENT_ID ?? "G-SAMPLE") : "",
      defaultCountry: env.DEFAULT_COUNTRY ?? "AU",
      enabled: destinations,
      googleValidateOnly: mode === "test",
      ga4Debug: mode === "test",
    },
    adminToken: env.ADMIN_TOKEN as string,
    ingestToken: env.INGEST_TOKEN as string,
    allowedOrigins: origins(env.ALLOWED_ORIGINS),
    trustProxy: env.TRUST_PROXY === "true",
    browserLimitPerMinute: number(env, "BROWSER_EVENTS_PER_MINUTE", 60, 1, 10_000),
    shopifySecret: env.SHOPIFY_WEBHOOK_SECRET ?? "",
    wooSecret: env.WOO_WEBHOOK_SECRET ?? "",
    hubspotSecret: env.HUBSPOT_CLIENT_SECRET ?? "",
    salesforceSecret: env.SALESFORCE_WEBHOOK_SECRET ?? "",
    shopDefaultConsent: consent,
    publicUrl: (env.PUBLIC_URL ?? "http://localhost:3000").replace(/\/$/, ""),
    currency: env.CURRENCY ?? "AUD",
    defaultOwner: env.DEFAULT_OWNER ?? "unassigned",
    dedupWindowHours: number(env, "DEDUP_WINDOW_HOURS", 48, 1, 24 * 30),
    dataDir: env.DATA_DIR ?? ".",
    port: number(env, "PORT", 3000, 1, 65535),
    mock: {
      failRate: number(env, "MOCK_FAIL_RATE", 0.02, 0, 1),
      rateLimitRate: number(env, "MOCK_RATE_LIMIT_RATE", 0.02, 0, 1),
    },
  };
}
