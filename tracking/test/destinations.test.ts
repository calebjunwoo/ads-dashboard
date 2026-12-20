import { describe, expect, it } from "vitest";
import {
  buildGa4,
  buildGoogleEnhanced,
  buildMetaCapi,
  type DestinationConfig,
} from "../src/destinations.js";
import { sha256Hex } from "../src/identity.js";
import type { TrackingEvent } from "../src/schema.js";

const config: DestinationConfig = {
  metaPixelId: "123",
  metaApiVersion: "v21.0",
  googleCustomerId: "1234567890",
  googleConversionAction: "customers/1234567890/conversionActions/42",
  ga4MeasurementId: "G-TEST",
  defaultCountry: "US",
};

const event: TrackingEvent = {
  schema_version: 1,
  event_id: "evt_9",
  event_name: "Purchase",
  event_time: 1765700000,
  source: "web",
  page_url: "https://shop.example/checkout",
  user: {
    email: " Jane.Doe@Gmail.com ",
    phone: "(650) 555-1234",
    country: "US",
    client_ip: "203.0.113.5",
    user_agent: "Mozilla/5.0",
    fbp: "fb.1.1.1",
    gclid: "Cj0Kabc",
    ga_client_id: "555.666",
  },
  consent: { ad_storage: "granted", ad_user_data: "granted" },
  value: 49.5,
  currency: "AUD",
};

describe("Meta Conversions API", () => {
  const req = buildMetaCapi(event, config);
  it("targets the pixel's events edge", () => {
    expect(req.ok && req.url).toBe("https://graph.facebook.com/v21.0/123/events");
  });
  it("hashes email (dots kept) and phone without the plus sign", () => {
    if (!req.ok) throw new Error(req.reason);
    const data = (req.body as { data: Record<string, any>[] }).data[0]!;
    expect(data.user_data.em).toEqual([sha256Hex("jane.doe@gmail.com")]);
    expect(data.user_data.ph).toEqual([sha256Hex("16505551234")]);
    expect(data.user_data.country).toEqual([sha256Hex("us")]);
    expect(data.user_data.client_ip_address).toBe("203.0.113.5");
    expect(data).toMatchObject({
      event_name: "Purchase",
      event_id: "evt_9",
      action_source: "website",
    });
    expect(data.custom_data).toEqual({ value: 49.5, currency: "AUD" });
  });
  it("adds the test event code only when given", () => {
    const withCode = buildMetaCapi(event, { ...config, metaTestEventCode: "TEST1" });
    expect(withCode.ok && (withCode.body as any).test_event_code).toBe("TEST1");
    expect(req.ok && "test_event_code" in (req.body as object)).toBe(false);
  });
  it("marks CRM events as system generated", () => {
    const r = buildMetaCapi({ ...event, source: "crm" }, config);
    expect(r.ok && (r.body as any).data[0].action_source).toBe("system_generated");
  });
});

describe("Google Ads enhanced conversions", () => {
  const req = buildGoogleEnhanced(event, config);
  it("hashes the Gmail address without dots and the phone with the plus sign", () => {
    if (!req.ok) throw new Error(req.reason);
    expect(req.url).toBe(
      "https://googleads.googleapis.com/v21/customers/1234567890:uploadClickConversions",
    );
    const c = (req.body as any).conversions[0];
    expect(c.userIdentifiers).toEqual([
      { hashedEmail: sha256Hex("janedoe@gmail.com") },
      { hashedPhoneNumber: sha256Hex("+16505551234") },
    ]);
    expect(c).toMatchObject({
      gclid: "Cj0Kabc",
      orderId: "evt_9",
      conversionValue: 49.5,
      currencyCode: "AUD",
      conversionDateTime: "2025-12-14 08:13:20+00:00",
      consent: { adUserData: "GRANTED" },
    });
    expect((req.body as any).partialFailure).toBe(true);
  });
  it("skips an event with neither a click id nor user data", () => {
    const r = buildGoogleEnhanced({ ...event, user: {} }, config);
    expect(r).toEqual({ ok: false, reason: "no gclid or user identifiers" });
  });
});

describe("GA4 Measurement Protocol", () => {
  it("maps the event name and sends no personal data", () => {
    const req = buildGa4(event, config);
    if (!req.ok) throw new Error(req.reason);
    expect(req.url).toBe("https://www.google-analytics.com/mp/collect?measurement_id=G-TEST");
    expect(req.body).toEqual({
      client_id: "555.666",
      timestamp_micros: 1765700000000000,
      consent: { ad_user_data: "GRANTED", ad_personalization: "GRANTED" },
      events: [
        { name: "purchase", params: { currency: "AUD", value: 49.5, transaction_id: "evt_9" } },
      ],
    });
    expect(JSON.stringify(req.body)).not.toMatch(/gmail|650/i);
  });
  it("needs a client id", () => {
    const r = buildGa4({ ...event, user: { email: "a@b.com" } }, config);
    expect(r).toEqual({ ok: false, reason: "no GA4 client id" });
  });
});

describe("personal data", () => {
  it("never puts a raw email or phone in any request", () => {
    for (const build of [buildMetaCapi, buildGoogleEnhanced, buildGa4]) {
      const r = build(event, config);
      const text = JSON.stringify(r);
      expect(text).not.toMatch(/jane|doe|555-1234|6505551234/i);
    }
  });
});

describe("test-mode requests", () => {
  it("asks Google to validate only and sends GA4 to its debug endpoint", async () => {
    const { buildGoogleEnhanced, buildGa4 } = await import("../src/destinations.js");
    const event = {
      schema_version: 1 as const,
      event_id: "t1",
      event_name: "Lead" as const,
      event_time: 1765700000,
      source: "web" as const,
      user: { email: "a@b.co", ga_client_id: "1.2" },
      consent: { ad_storage: "granted" as const, ad_user_data: "granted" as const },
    };
    const cfg = {
      metaPixelId: "1",
      metaApiVersion: "v21.0",
      googleCustomerId: "2",
      googleConversionAction: "customers/2/conversionActions/3",
      ga4MeasurementId: "G-X",
      googleValidateOnly: true,
      ga4Debug: true,
    };
    const g = buildGoogleEnhanced(event, cfg);
    expect(g.ok && (g.body as { validateOnly?: boolean }).validateOnly).toBe(true);
    const a = buildGa4(event, cfg);
    expect(a.ok && a.url).toMatch(/^https:\/\/www\.google-analytics\.com\/debug\/mp\/collect\?/);
    const live = buildGoogleEnhanced(event, { ...cfg, googleValidateOnly: false });
    expect(live.ok && "validateOnly" in (live.body as object)).toBe(false);
  });
});
