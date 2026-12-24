import { serve } from "@hono/node-server";
import { Analytics } from "@segment/analytics-node";
import { expect, it } from "vitest";
import type { Row } from "../src/collect.js";
import { createCollector } from "../src/collector.js";

it("takes events from Segment's own Node library, unchanged", async () => {
  const rows: Row[] = [];
  const app = createCollector({
    writeKeys: new Map([["key-12345", "backend"]]),
    allowedOrigins: [],
    store: (r) => {
      rows.push(...r);
    },
    allow: () => true,
    clientIp: () => undefined,
    now: Date.now,
    log: () => {},
  });
  const server = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" });
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address() as { port: number };
  const errors: unknown[] = [];
  const analytics = new Analytics({ writeKey: "key-12345", host: `http://127.0.0.1:${port}` });
  analytics.on("error", (e) => errors.push(e));
  analytics.identify({ userId: "u1", traits: { plan: "pro", email: "jane@example.com" } });
  analytics.track({ userId: "u1", event: "Signed Up", properties: { plan: "pro" } });
  analytics.page({ anonymousId: "a1", properties: { url: "https://x.example/a?q=1" } });
  await analytics.closeAndFlush();
  server.close();
  expect(errors).toEqual([]);
  expect(rows.map((r) => [r.type, r.event, r.source])).toEqual([
    ["identify", "identify", "backend"],
    ["track", "Signed Up", "backend"],
    ["page", "page", "backend"],
  ]);
  expect(JSON.stringify(rows)).not.toContain("jane@");
  expect(rows[2]?.context.page).toMatchObject({ url: "https://x.example/a" });
});
