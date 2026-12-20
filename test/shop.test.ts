import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseEvent } from "../src/schema.js";
import {
  fromShopifyOrder,
  fromWooOrder,
  SentOrderStore,
  verifyShopify,
  verifyWoo,
} from "../src/shop.js";

const SECRET = "shop-secret";
const sign = (body: string) => createHmac("sha256", SECRET).update(body).digest("base64");

const shopifyOrder = {
  id: 5101,
  email: " Jane@Example.com ",
  phone: null,
  currency: "AUD",
  total_price: "129.90",
  processed_at: "2026-12-14T08:13:20+11:00",
  test: false,
  landing_site: "/products/shoe?utm_source=google&gclid=Cj0KCQ_abc&fbclid=IwAR_xyz",
  browser_ip: "203.0.113.9",
  client_details: { user_agent: "Mozilla/5.0" },
  customer: { id: 77 },
  billing_address: { country_code: "AU", phone: "0412 345 678" },
  note_attributes: [
    { name: "_ga_client_id", value: "555.666" },
    { name: "_fbp", value: "fb.1.1765600000000.123" },
  ],
};

describe("Shopify webhook", () => {
  it("accepts the base64 HMAC of the raw body and nothing else", () => {
    const body = JSON.stringify(shopifyOrder);
    expect(verifyShopify(SECRET, body, sign(body))).toEqual({ ok: true });
    expect(verifyShopify(SECRET, `${body} `, sign(body))).toEqual({
      ok: false,
      reason: "bad signature",
    });
    expect(verifyShopify(SECRET, body, "")).toEqual({ ok: false, reason: "missing signature" });
    expect(verifyShopify("", body, sign(body))).toEqual({ ok: false, reason: "no secret set" });
  });

  it("turns a paid order into one valid Purchase keyed by the order ID", () => {
    const result = fromShopifyOrder(shopifyOrder, { defaultConsent: "denied" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const e = result.event;
    expect(parseEvent(e).ok).toBe(true);
    expect(e).toMatchObject({
      event_id: "5101",
      event_name: "Purchase",
      source: "server",
      value: 129.9,
      currency: "AUD",
      event_time: Math.floor(Date.parse("2026-12-14T08:13:20+11:00") / 1000),
    });
    expect(e.user).toMatchObject({
      email: " Jane@Example.com ",
      phone: "0412 345 678",
      country: "AU",
      external_id: "77",
      client_ip: "203.0.113.9",
      user_agent: "Mozilla/5.0",
      gclid: "Cj0KCQ_abc",
      ga_client_id: "555.666",
      fbp: "fb.1.1765600000000.123",
    });
    expect(e.user.fbc).toBe(`fb.1.${Date.parse("2026-12-14T08:13:20+11:00")}.IwAR_xyz`);
  });

  it("denies ad consent unless the storefront recorded it or the default says otherwise", () => {
    const denied = fromShopifyOrder(shopifyOrder, { defaultConsent: "denied" });
    expect(denied.ok && denied.event.consent).toEqual({
      ad_storage: "denied",
      ad_user_data: "denied",
    });
    const recorded = fromShopifyOrder(
      {
        ...shopifyOrder,
        note_attributes: [
          { name: "_ad_storage", value: "granted" },
          { name: "_ad_user_data", value: "granted" },
        ],
      },
      { defaultConsent: "denied" },
    );
    expect(recorded.ok && recorded.event.consent).toEqual({
      ad_storage: "granted",
      ad_user_data: "granted",
    });
    const refused = fromShopifyOrder(
      { ...shopifyOrder, note_attributes: [{ name: "_ad_user_data", value: "denied" }] },
      { defaultConsent: "granted" },
    );
    expect(refused.ok && refused.event.consent.ad_user_data).toBe("denied");
  });

  it("skips test orders and orders without an ID or a total", () => {
    expect(fromShopifyOrder({ ...shopifyOrder, test: true }, { defaultConsent: "denied" })).toEqual(
      { ok: false, reason: "test order" },
    );
    expect(
      fromShopifyOrder({ ...shopifyOrder, id: undefined }, { defaultConsent: "denied" }),
    ).toEqual({ ok: false, reason: "order has no id" });
    expect(
      fromShopifyOrder({ ...shopifyOrder, total_price: "abc" }, { defaultConsent: "denied" }),
    ).toEqual({ ok: false, reason: "order has no usable total" });
  });
});

const wooOrder = {
  id: 812,
  status: "processing",
  currency: "USD",
  total: "54.00",
  date_created_gmt: "2026-12-14T01:00:00",
  customer_id: 0,
  customer_ip_address: "198.51.100.4",
  customer_user_agent: "Mozilla/5.0",
  billing: { email: "sam@example.com", phone: "+1 415 555 0100", country: "US" },
  meta_data: [
    { key: "_gclid", value: "EAIaIQ" },
    { key: "_ga_client_id", value: "111.222" },
  ],
};

describe("WooCommerce webhook", () => {
  it("uses the same base64 HMAC scheme over the raw body", () => {
    const body = JSON.stringify(wooOrder);
    expect(verifyWoo(SECRET, body, sign(body))).toEqual({ ok: true });
    expect(verifyWoo(SECRET, body, sign("other"))).toEqual({ ok: false, reason: "bad signature" });
  });

  it("sends paid statuses only, with the GMT creation time", () => {
    const result = fromWooOrder(wooOrder, { defaultConsent: "denied" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(parseEvent(result.event).ok).toBe(true);
    expect(result.event).toMatchObject({
      event_id: "812",
      value: 54,
      currency: "USD",
      event_time: Date.parse("2026-12-14T01:00:00Z") / 1000,
    });
    expect(result.event.user).toMatchObject({
      email: "sam@example.com",
      country: "US",
      gclid: "EAIaIQ",
      ga_client_id: "111.222",
      client_ip: "198.51.100.4",
    });
    expect(result.event.user.external_id).toBeUndefined();
    for (const status of ["pending", "on-hold", "cancelled", "refunded", "failed"]) {
      expect(fromWooOrder({ ...wooOrder, status }, { defaultConsent: "denied" })).toEqual({
        ok: false,
        reason: `status ${status} is not paid`,
      });
    }
    expect(
      fromWooOrder({ ...wooOrder, status: "completed" }, { defaultConsent: "denied" }).ok,
    ).toBe(true);
  });
});

describe("SentOrderStore", () => {
  it("lets each shop order through once, however late the repeat webhook arrives", () => {
    const store = new SentOrderStore();
    expect(store.claim("woo", "812")).toBe(true);
    expect(store.claim("woo", "812")).toBe(false);
    expect(store.claim("shopify", "812")).toBe(true);
  });
});
