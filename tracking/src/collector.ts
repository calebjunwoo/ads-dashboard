import { type Context, Hono } from "hono";
import { collect, type Row } from "./collect.js";
import { LITE_JS } from "./lite.js";
import type { TrackingEvent } from "./schema.js";

const MAX_BODY_BYTES = 500 * 1024;
const MAX_BATCH = 100;
const TYPES: Record<string, string> = {
  t: "track",
  track: "track",
  p: "page",
  page: "page",
  i: "identify",
  identify: "identify",
};

export type CollectorDeps = {
  /** Write key to source name. A write key only names the source; it sits in the page's code. */
  writeKeys: Map<string, string>;
  allowedOrigins: string[];
  /** Takes the rows, or throws when it cannot keep them; the sender then gets a 503 and retries. */
  store: (rows: Row[]) => void | Promise<void>;
  /** Called for each recognised conversion, once its row is stored. */
  onConversion?: (event: TrackingEvent, c: Context) => Promise<void>;
  allow: (key: string) => boolean;
  clientIp: (c: Context) => string | undefined;
  /** Two-letter country the host worked out from the connection, if it does that. */
  country?: (c: Context) => string | undefined;
  defaultCountry?: string;
  now: () => number;
  log: (line: string) => void;
};

function basicUser(header: string | undefined): string {
  if (!header?.startsWith("Basic ")) return "";
  return Buffer.from(header.slice(6), "base64").toString("utf8").split(":")[0] ?? "";
}

/**
 * The Segment HTTP API: /v1/track, /v1/page, /v1/identify, /v1/batch, plus the one-letter paths
 * that analytics.js uses. Point a Segment library's host at this server to use it.
 */
export function createCollector(deps: CollectorDeps): Hono {
  const app = new Hono();
  const origins = new Set(deps.allowedOrigins);

  app.get("/lite.js", (c) => {
    c.header("content-type", "application/javascript; charset=utf-8");
    c.header("cache-control", "public, max-age=3600");
    c.header("cross-origin-resource-policy", "cross-origin");
    return c.body(LITE_JS);
  });

  /** Browsers send an Origin and it must be listed. Servers send none. */
  function originOk(c: Context): boolean {
    const origin = c.req.header("origin");
    if (!origin) return true;
    if (!origins.has(origin)) return false;
    c.header("access-control-allow-origin", origin);
    c.header("vary", "Origin");
    return true;
  }

  app.options("/v1/:call", (c) => {
    if (originOk(c)) {
      c.header("access-control-allow-methods", "POST");
      c.header("access-control-allow-headers", "content-type, authorization");
      c.header("access-control-max-age", "600");
    }
    return c.body(null, 204);
  });

  app.post("/v1/:call", async (c) => {
    if (!originOk(c)) return c.json({ error: "origin is not allowed" }, 403);
    const call = c.req.param("call");
    const type = TYPES[call];
    if (!type && call !== "batch" && call !== "b") return c.json({ error: "unknown call" }, 404);
    if (!deps.allow(deps.clientIp(c) ?? "unknown")) {
      return c.json({ error: "too many events" }, 429);
    }

    const body = await c.req.text();
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) {
      return c.json({ error: "body is over 500 KB" }, 413);
    }
    let input: Record<string, unknown>;
    try {
      input = JSON.parse(body);
      if (input === null || typeof input !== "object" || Array.isArray(input)) throw new Error();
    } catch {
      return c.json({ error: "body is not a JSON object" }, 400);
    }

    const key = basicUser(c.req.header("authorization")) || input.writeKey;
    const source = typeof key === "string" ? deps.writeKeys.get(key) : undefined;
    if (!source) return c.json({ error: "unknown write key" }, 401);

    const messages = type ? [{ ...input, type }] : input.batch;
    if (!Array.isArray(messages)) return c.json({ error: "batch: a list is needed" }, 400);
    if (messages.length > MAX_BATCH) return c.json({ error: `at most ${MAX_BATCH} messages` }, 413);

    const rows: Row[] = [];
    const conversions: TrackingEvent[] = [];
    const rejected: { index: number; reason: string }[] = [];
    for (const [index, message] of messages.entries()) {
      const isObject = message !== null && typeof message === "object";
      // In a batch, sentAt is on the envelope.
      const result = collect(isObject ? { sentAt: input.sentAt, ...message } : message, {
        source,
        receivedAt: deps.now(),
        userAgent: c.req.header("user-agent"),
        country: deps.country?.(c),
        defaultCountry: deps.defaultCountry,
      });
      if (!result.ok) {
        rejected.push({ index, reason: result.reason });
        continue;
      }
      rows.push(result.row);
      if (result.conversion) conversions.push(result.conversion);
    }

    if (rows.length) {
      try {
        await deps.store(rows);
      } catch (e) {
        const err = e as Error & { code?: string };
        deps.log(JSON.stringify({ collect: "store failed", error: err.code ?? err.name }));
        return c.json({ error: "could not store events; try again" }, 503);
      }
    }
    for (const event of conversions) await deps.onConversion?.(event, c);
    deps.log(JSON.stringify({ collect: source, stored: rows.length, rejected: rejected.length }));
    // Segment libraries treat a 4xx as final, so a partly bad batch is still a 200.
    if (!rows.length && rejected.length) return c.json({ success: false, rejected }, 400);
    return c.json(rejected.length ? { success: true, rejected } : { success: true });
  });

  return app;
}
