import type { IncomingMessage, ServerResponse } from "node:http";
import { getRequestListener } from "@hono/node-server";
import { Hono } from "hono";
import pg from "pg";
import { createCollector } from "./collector.js";
import { loadCollect, origins } from "./config.js";
import { rateLimiter } from "./server.js";
import { postgresSink } from "./warehouse.js";

/**
 * Event collection alone, for a host that runs functions and keeps no disk (Vercel). Rows go
 * straight to Postgres, so an outage there answers 503 and the sender has to retry. The
 * conversion side needs its disk for deduplication and is not here.
 */
export function createServerless(env: Record<string, string | undefined>): Hono {
  const config = loadCollect(env);
  if (config?.warehouse.kind !== "postgres") throw new Error("Set WAREHOUSE=postgres");
  const pool = new pg.Pool({
    connectionString: config.warehouse.url,
    max: 1,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 5000,
    ssl: env.WAREHOUSE_CA ? { ca: env.WAREHOUSE_CA.replaceAll("\\n", "\n") } : undefined,
  });
  pool.on("error", (e) => console.log(JSON.stringify({ warehouse: "connection", error: e.name })));
  const sink = postgresSink(pool, config.warehouse.table);
  const app = new Hono();
  app.get("/health", (c) => c.json({ ok: true }));
  app.route(
    "/",
    createCollector({
      writeKeys: config.writeKeys,
      allowedOrigins: origins(env.ALLOWED_ORIGINS),
      store: (rows) => sink.write(rows),
      allow: rateLimiter(Number(env.BROWSER_EVENTS_PER_MINUTE || 60), Date.now),
      clientIp: (c) => c.req.header("x-real-ip"),
      country: (c) => c.req.header("x-vercel-ip-country"),
      now: Date.now,
      log: (line) => console.log(line),
    }),
  );
  return app;
}

let listener: ReturnType<typeof getRequestListener> | undefined;

export default function handler(req: IncomingMessage, res: ServerResponse) {
  listener ??= getRequestListener(createServerless(process.env).fetch);
  return listener(req, res);
}
