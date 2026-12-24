import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { cleanUrl, collect, deviceFrom } from "../src/collect.js";
import { loadCollect, writeKeys } from "../src/config.js";
import { sha256Hex } from "../src/identity.js";
import { LITE_JS } from "../src/lite.js";
import { Outbox, type Sink } from "../src/warehouse.js";
import { AUTH, NOW, setup } from "./helpers.js";

const AT = NOW * 1000;
const meta = { source: "site", receivedAt: AT, country: "AU" };
const base = { type: "track", messageId: "m1", anonymousId: "a1", event: "Clicked" };

function ok(input: unknown, m = meta) {
  const r = collect(input, m);
  if (!r.ok) throw new Error(r.reason);
  return r;
}

describe("collect", () => {
  it("keeps personal data out of the row wherever it is put", () => {
    const { row } = ok({
      ...base,
      userId: "Jane@Example.com",
      properties: {
        email: " Jane@Example.com ",
        note: "write to jane@example.com",
        nested: {
          Phone: "0412 345 678",
          ip: "203.0.113.9",
          list: [{ user_email: "jane@example.com" }],
        },
        url: "https://x.example/?token=abc",
      },
      traits: { firstName: "Jane", plan: "pro" },
      context: {
        ip: "203.0.113.9",
        userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Mobile",
        page: {
          url: "https://x.example/a?email=jane%40example.com&utm_source=news",
          search: "?email=jane@example.com",
        },
      },
    });
    const stored = JSON.stringify(row).toLowerCase();
    for (const secret of ["jane", "203.0.113.9", "412345678", "token=abc", "cpu iphone"]) {
      expect(stored).not.toContain(secret);
    }
    expect(row.user_id).toBe(sha256Hex("jane@example.com"));
    expect(row.properties.email_sha256).toBe(sha256Hex("jane@example.com"));
    expect((row.properties.nested as any).phone_sha256).toBe(sha256Hex("+61412345678"));
    expect(row.traits).toEqual({ plan: "pro" });
    expect(row.device).toBe("mobile");
    expect(row.context.page).toEqual({ url: "https://x.example/a?utm_source=news", path: "/a" });
  });

  it("keeps a click ID only with ad consent, but always says which kind it was", () => {
    const url = "https://x.example/?gclid=ABC&utm_medium=cpc&q=secret";
    expect(cleanUrl(url, false)).toEqual({
      url: "https://x.example/?utm_medium=cpc",
      clickId: "gclid",
    });
    expect(cleanUrl(url, true)?.url).toBe("https://x.example/?gclid=ABC&utm_medium=cpc");
    expect(cleanUrl("javascript:alert(1)", true)).toBeNull();
  });

  it("removes characters Postgres cannot store in JSON", () => {
    const { row } = ok({ ...base, properties: { a: "x\u0000y", b: "\ud800z" } });
    expect(row.properties).toEqual({ a: "xy", b: "\ufffdz" });
  });

  it("corrects a wrong device clock and never puts an event in the future", () => {
    const wrong = AT + 3_600_000; // an hour fast
    const { row } = ok({
      ...base,
      timestamp: new Date(wrong - 10_000).toISOString(),
      sentAt: new Date(wrong).toISOString(),
    });
    expect(row.occurred_at).toBe(new Date(AT - 10_000).toISOString());
    expect(ok({ ...base, timestamp: new Date(wrong).toISOString() }).row.occurred_at).toBe(
      row.received_at,
    );
    expect(ok({ ...base, timestamp: "yesterday" }).row.occurred_at).toBe(row.received_at);
  });

  it("names the field that is wrong and never the value", () => {
    const r = collect({ ...base, type: "alias", messageId: "" }, meta);
    expect(r).toEqual({ ok: false, reason: expect.stringMatching(/type: .*messageId: /) });
    expect(collect({ ...base, anonymousId: null }, meta).ok).toBe(false);
    expect(collect({ ...base, event: undefined }, meta).ok).toBe(false);
    expect(collect({ ...base, properties: { a: "x".repeat(33_000) } }, meta).ok).toBe(false);
  });

  it("turns Order Completed into a purchase, with ad consent only when it is given", () => {
    const order = {
      ...base,
      event: "Order Completed",
      properties: { order_id: 42, total: "19.50", currency: "aud" },
      context: {
        traits: { email: "jane@example.com" },
        page: { url: "https://x.example/?gclid=G1" },
      },
    };
    const denied = ok(order).conversion;
    expect(denied).toMatchObject({
      event_id: "42",
      event_name: "Purchase",
      value: 19.5,
      currency: "AUD",
      consent: { ad_storage: "denied", ad_user_data: "denied" },
    });
    expect(denied?.user.gclid).toBeUndefined();
    const granted = ok({
      ...order,
      context: { ...order.context, consent: { categoryPreferences: { Advertising: true } } },
    });
    expect(granted.conversion?.user.gclid).toBe("G1");
    expect(granted.row.ad_consent).toBe(true);
    expect(ok({ ...order, properties: { order_id: 42 } }).conversion).toBeNull();
    expect(ok(base).conversion).toBeNull();
  });

  it("sorts user agents", () => {
    expect(deviceFrom("Mozilla/5.0 (compatible; Googlebot/2.1)")).toBe("bot");
    expect(deviceFrom("Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile Safari")).toBe("mobile");
    expect(deviceFrom("Mozilla/5.0 (Linux; Android 15; SM-X910) Safari")).toBe("tablet");
    expect(deviceFrom("Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) Safari")).toBe("desktop");
    expect(deviceFrom(undefined)).toBe("unknown");
  });
});

function collector(overrides = {}) {
  const written: unknown[] = [];
  let down = false;
  const sink: Sink = {
    name: "postgres",
    write: async (rows) => {
      if (down) throw Object.assign(new Error("value jane@example.com"), { code: "ECONNREFUSED" });
      written.push(...rows);
    },
  };
  const outbox = new Outbox(":memory:", sink, () => AT, 2);
  const s = setup([200], {
    collect: { writeKeys: new Map([["key-12345", "site"]]), outbox, countryHeader: "cf-ipcountry" },
    ...overrides,
  });
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    s.app.request(path, { method: "POST", body: JSON.stringify(body), headers });
  return { ...s, outbox, written, post, setDown: (v: boolean) => (down = v) };
}
const page = { messageId: "p1", anonymousId: "a1", writeKey: "key-12345" };

describe("collector", () => {
  it("speaks the Segment API: long and short paths, body key or Basic auth, batches", async () => {
    const c = collector();
    expect((await c.post("/v1/p", page, { "cf-ipcountry": "au" })).status).toBe(200);
    const basic = { authorization: `Basic ${Buffer.from("key-12345:").toString("base64")}` };
    const batch = { batch: [base, { ...base, messageId: "m2", type: "identify", userId: "u1" }] };
    expect((await c.post("/v1/batch", batch, basic)).status).toBe(200);
    expect(await c.outbox.flush()).toBe(3);
    expect(c.written.map((r: any) => [r.type, r.country])).toEqual([
      ["page", "AU"],
      ["track", null],
      ["identify", null],
    ]);
  });

  it("turns away unknown keys, origins, calls and floods", async () => {
    const c = collector();
    expect((await c.post("/v1/page", { ...page, writeKey: "nope" })).status).toBe(401);
    expect((await c.post("/v1/page", page, { origin: "https://evil.example" })).status).toBe(403);
    expect((await c.post("/v1/group", page)).status).toBe(404);
    expect((await c.post("/v1/page", [page])).status).toBe(400);
    const codes = [];
    for (let i = 0; i < 6; i++) codes.push((await c.post("/v1/page", page)).status);
    expect(codes).toContain(429);
    const good = await collector().post("/v1/page", page, { origin: "https://shop.example" });
    expect(good.headers.get("access-control-allow-origin")).toBe("https://shop.example");
  });

  it("keeps the good messages of a partly bad batch and says what was wrong", async () => {
    const c = collector();
    const r = await c.post("/v1/batch", {
      writeKey: "key-12345",
      batch: [base, { type: "track" }, null],
    });
    expect(r.status).toBe(200);
    expect(((await r.json()) as any).rejected.map((x: any) => x.index)).toEqual([1, 2]);
    expect((await c.post("/v1/track", page)).status).toBe(400);
  });

  it("keeps rows through a warehouse outage and never logs what the database said", async () => {
    const c = collector();
    c.setDown(true);
    for (const id of ["1", "2", "3"]) await c.post("/v1/page", { ...page, messageId: id });
    expect(await c.outbox.flush()).toBe(0);
    expect(c.outbox.status()).toMatchObject({ pending: 3, lastError: "ECONNREFUSED" });
    c.setDown(false);
    expect(await c.outbox.flush()).toBe(3);
    expect(c.outbox.status()).toMatchObject({ pending: 0, lastError: null });
    const status = await c.app.request("/status", {
      headers: { authorization: "Bearer admin-token" },
    });
    expect(((await status.json()) as any).warehouse.pending).toBe(0);
  });

  it("answers 503 when it cannot keep the rows, so the sender tries again", async () => {
    const c = collector();
    c.outbox.add = () => {
      throw new Error("disk full");
    };
    expect((await c.post("/v1/page", page)).status).toBe(503);
  });

  it("sends a conversion on once, and not again when it also arrives at /events", async () => {
    const c = collector();
    const order = {
      ...base,
      writeKey: "key-12345",
      event: "Order Completed",
      properties: { order_id: "o1", total: 5, currency: "AUD", email: "jane@example.com" },
      context: { consent: { categoryPreferences: { Advertising: true } } },
    };
    await c.post("/v1/track", order);
    expect(c.sent).toEqual(["meta:o1", "google:o1"]);
    const copy = {
      schema_version: 1,
      event_id: "o1",
      event_name: "Purchase",
      event_time: NOW,
      source: "server",
      user: {},
      consent: { ad_storage: "granted", ad_user_data: "granted" },
      value: 5,
      currency: "AUD",
    };
    await c.post("/events", copy, AUTH);
    expect(c.sent).toHaveLength(2);
  });

  it("is off without a warehouse", async () => {
    const { app } = setup();
    expect((await app.request("/v1/page", { method: "POST", body: "{}" })).status).toBe(404);
    expect((await app.request("/lite.js")).status).toBe(404);
  });
});

describe("cookie-free script", () => {
  function load(navigator: Record<string, unknown> = {}) {
    const posted: any[] = [];
    const win: Record<string, any> = {
      navigator,
      location: { href: "https://x.example/a" },
      document: {
        get cookie() {
          throw new Error("read a cookie");
        },
        set cookie(_: string) {
          throw new Error("wrote a cookie");
        },
        currentScript: { src: "https://t.example/lite.js", getAttribute: () => "key-12345" },
        documentElement: { lang: "en" },
        referrer: "",
        title: "A",
      },
      get localStorage() {
        throw new Error("touched storage");
      },
      get sessionStorage() {
        throw new Error("touched storage");
      },
      crypto: { randomUUID: () => `id-${Math.random()}` },
      fetch: async (url: string, init: { body: string }) => {
        posted.push({ url, body: JSON.parse(init.body) });
      },
      Date,
      Math,
      JSON,
    };
    win.window = win;
    runInNewContext(LITE_JS, win);
    return { win, posted };
  }

  it("sends messages the collector accepts, without touching cookies or storage", () => {
    const { win, posted } = load();
    win.lite.track("Project Opened", { project: "x" });
    expect(posted.map((p) => p.url)).toEqual([
      "https://t.example/v1/page",
      "https://t.example/v1/track",
    ]);
    expect(posted[0].body.anonymousId).toBe(posted[1].body.anonymousId);
    expect(collect({ ...posted[1].body, type: "track" }, meta).ok).toBe(true);
  });

  it("does nothing for visitors who opted out in their browser", () => {
    for (const nav of [{ globalPrivacyControl: true }, { doNotTrack: "1" }]) {
      const { win, posted } = load(nav);
      win.lite.track("x");
      expect(posted).toEqual([]);
    }
  });
});

describe("collection settings", () => {
  it("is off by default and names what is missing", () => {
    expect(loadCollect({})).toBeNull();
    expect(() => loadCollect({ WRITE_KEYS: "key-12345:site" })).toThrow("WAREHOUSE is off");
    expect(() => loadCollect({ WAREHOUSE: "postgres" })).toThrow("WRITE_KEYS, WAREHOUSE_URL");
    expect(() => loadCollect({ WAREHOUSE: "bigquery", WRITE_KEYS: "key-12345:site" })).toThrow(
      "BIGQUERY_PROJECT, WAREHOUSE_TABLE, BIGQUERY_KEY",
    );
    expect(() => writeKeys("short:site")).toThrow("at least 8");
    expect([...writeKeys("key-12345:site, key-67890:app")]).toHaveLength(2);
  });
});
