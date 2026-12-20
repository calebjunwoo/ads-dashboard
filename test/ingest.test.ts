import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { AUTH, NOW, SECRET, setup } from "./helpers.js";

const lead = {
  schema_version: 1,
  event_id: "lead-1",
  event_name: "Lead",
  event_time: NOW,
  source: "web",
  user: { email: "jane@example.com", ga_client_id: "1.1" },
  consent: { ad_storage: "granted", ad_user_data: "granted" },
};
const BROWSER = {
  origin: "https://shop.example",
  "x-forwarded-for": "203.0.113.7, 10.0.0.1",
  "user-agent": "Mozilla/5.0 test",
};

describe("who may send events", () => {
  it("refuses events with neither the ingest token nor an allowed origin", async () => {
    const { app, sent } = setup();
    const body = JSON.stringify(lead);
    expect((await app.request("/events", { method: "POST", body })).status).toBe(401);
    expect(
      (
        await app.request("/events", {
          method: "POST",
          body,
          headers: { authorization: "Bearer wrong" },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await app.request("/events", {
          method: "POST",
          body,
          headers: { origin: "https://evil.example" },
        })
      ).status,
    ).toBe(401);
    expect(sent).toEqual([]);
  });

  it("takes browser events from an allowed origin, with CORS and the caller's IP and browser", async () => {
    const { app, bodies } = setup();
    const res = await app.request("/events", {
      method: "POST",
      body: JSON.stringify({ ...lead, user: { ...lead.user, client_ip: "1.2.3.4" } }),
      headers: BROWSER,
    });
    expect(res.status).toBe(202);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://shop.example");
    const meta = bodies[0] as { data: { user_data: Record<string, unknown> }[] };
    expect(meta.data[0]!.user_data.client_ip_address).toBe("203.0.113.7");
    expect(meta.data[0]!.user_data.client_user_agent).toBe("Mozilla/5.0 test");
  });

  it("only lets the browser send web events, in small batches", async () => {
    const { app } = setup();
    const server = await app.request("/events", {
      method: "POST",
      body: JSON.stringify({ ...lead, source: "server" }),
      headers: BROWSER,
    });
    expect(server.status).toBe(202);
    expect(((await server.json()) as { rejected: unknown[] }).rejected).toEqual([
      { index: 0, reason: "source: browsers may only send web events" },
    ]);
    const many = Array.from({ length: 11 }, (_, i) => ({ ...lead, event_id: `l${i}` }));
    expect(
      (
        await app.request("/events", {
          method: "POST",
          body: JSON.stringify(many),
          headers: BROWSER,
        })
      ).status,
    ).toBe(413);
  });

  it("rate-limits one browser IP", async () => {
    const { app } = setup();
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) {
      const res = await app.request("/events", {
        method: "POST",
        body: JSON.stringify({ ...lead, event_id: `r${i}` }),
        headers: BROWSER,
      });
      statuses.push(res.status);
    }
    expect(statuses).toEqual([202, 202, 202, 202, 202, 429, 429]);
    const other = await app.request("/events", {
      method: "POST",
      body: JSON.stringify({ ...lead, event_id: "other" }),
      headers: { ...BROWSER, "x-forwarded-for": "198.51.100.1" },
    });
    expect(other.status).toBe(202);
    const server = await app.request("/events", {
      method: "POST",
      body: JSON.stringify({ ...lead, event_id: "srv" }),
      headers: AUTH,
    });
    expect(server.status).toBe(202);
  });

  it("answers the CORS preflight for allowed origins only", async () => {
    const { app } = setup();
    const ok = await app.request("/events", {
      method: "OPTIONS",
      headers: { origin: "https://shop.example", "access-control-request-method": "POST" },
    });
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-methods")).toContain("POST");
    const no = await app.request("/events", {
      method: "OPTIONS",
      headers: { origin: "https://evil.example", "access-control-request-method": "POST" },
    });
    expect(no.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("reports health without auth", async () => {
    const { app } = setup();
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, deadLetters: 0 });
  });
});

const sign = (body: string) => createHmac("sha256", SECRET).update(body).digest("base64");
const order = {
  id: 9001,
  email: "pat@example.com",
  currency: "AUD",
  total_price: "80.00",
  processed_at: "2026-12-14T08:00:00Z",
  landing_site: "/?gclid=abc",
  note_attributes: [
    { name: "_ad_storage", value: "granted" },
    { name: "_ad_user_data", value: "granted" },
    { name: "_ga_client_id", value: "9.9" },
  ],
};
function shopify(body: string, topic = "orders/paid", signature = sign(body)) {
  return {
    method: "POST",
    body,
    headers: { "x-shopify-hmac-sha256": signature, "x-shopify-topic": topic },
  };
}

describe("shop webhooks", () => {
  it("sends a paid Shopify order once, however many times Shopify retries", async () => {
    const { app, sent } = setup();
    const body = JSON.stringify(order);
    const first = (await (await app.request("/shop/shopify", shopify(body))).json()) as {
      delivered: number;
    };
    expect(first.delivered).toBe(3);
    expect(sent).toEqual(["meta:9001", "google:9001", "ga4:9001"]);
    const again = (await (await app.request("/shop/shopify", shopify(body))).json()) as {
      duplicate: boolean;
    };
    expect(again.duplicate).toBe(true);
    expect(sent).toHaveLength(3);
  });

  it("rejects a bad signature and ignores other topics with 200 so Shopify stops retrying", async () => {
    const { app, sent } = setup();
    const body = JSON.stringify(order);
    expect(
      (await app.request("/shop/shopify", shopify(body, "orders/paid", sign("x")))).status,
    ).toBe(401);
    const other = await app.request("/shop/shopify", shopify(body, "orders/create"));
    expect(other.status).toBe(200);
    expect(await other.json()).toEqual({ ignored: "topic orders/create" });
    const testOrder = await app.request(
      "/shop/shopify",
      shopify(JSON.stringify({ ...order, test: true })),
    );
    expect(await testOrder.json()).toEqual({ ignored: "test order" });
    expect(sent).toEqual([]);
  });

  it("answers WooCommerce's ping, waits for a paid status, then sends once", async () => {
    const { app, sent } = setup();
    const ping = await app.request("/shop/woo", {
      method: "POST",
      body: "webhook_id=12",
      headers: { "x-wc-webhook-signature": sign("webhook_id=12") },
    });
    expect(ping.status).toBe(200);
    const woo = {
      id: 33,
      status: "pending",
      currency: "USD",
      total: "20.00",
      date_created_gmt: "2026-12-14T01:00:00",
      billing: { email: "sam@example.com" },
      meta_data: [{ key: "_ga_client_id", value: "3.3" }],
    };
    const post = (o: object) => {
      const body = JSON.stringify(o);
      return app.request("/shop/woo", {
        method: "POST",
        body,
        headers: { "x-wc-webhook-signature": sign(body), "x-wc-webhook-topic": "order.updated" },
      });
    };
    expect(await (await post(woo)).json()).toEqual({ ignored: "status pending is not paid" });
    expect(
      ((await (await post({ ...woo, status: "processing" })).json()) as { delivered: number })
        .delivered,
    ).toBe(1);
    expect(
      ((await (await post({ ...woo, status: "completed" })).json()) as { duplicate: boolean })
        .duplicate,
    ).toBe(true);
    // Consent defaults to denied, so only GA4 receives it.
    expect(sent).toEqual(["ga4:33"]);
  });

  it("returns 404 for a shop whose secret is not set", async () => {
    const { app } = setup([200], { wooSecret: "" });
    expect((await app.request("/shop/woo", { method: "POST", body: "{}" })).status).toBe(404);
  });
});

describe("CRM webhooks without a secret", () => {
  it("are off, so an empty key can never sign a request", async () => {
    const { app } = setup([200], { hubspotSecret: "", salesforceSecret: "" });
    const body = JSON.stringify({ objectId: 1 });
    const ts = String(NOW * 1000);
    const sig = createHmac("sha256", "")
      .update(`POSThttps://hooks.example/crm/hubspot${body}${ts}`)
      .digest("base64");
    const hub = await app.request("/crm/hubspot", {
      method: "POST",
      body,
      headers: { "x-hubspot-signature-v3": sig, "x-hubspot-request-timestamp": ts },
    });
    expect(hub.status).toBe(404);
    expect((await app.request("/crm/salesforce", { method: "POST", body })).status).toBe(404);
  });
});
