import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

const base = { ADMIN_TOKEN: "a".repeat(24), INGEST_TOKEN: "i".repeat(24) };
const meta = { META_PIXEL_ID: "123", META_ACCESS_TOKEN: "mt" };
const google = {
  GOOGLE_CUSTOMER_ID: "123-456-7890",
  GOOGLE_CONVERSION_ACTION: "customers/1234567890/conversionActions/9",
  GOOGLE_DEVELOPER_TOKEN: "dev",
  GOOGLE_CLIENT_ID: "cid",
  GOOGLE_CLIENT_SECRET: "cs",
  GOOGLE_REFRESH_TOKEN: "rt",
};
const ga4 = { GA4_MEASUREMENT_ID: "G-ABC123", GA4_API_SECRET: "gs" };

describe("loadConfig", () => {
  it("defaults to the mock platforms with every destination on", () => {
    const c = loadConfig(base);
    expect(c.mode).toBe("mock");
    expect(c.destinations).toEqual(["meta", "google", "ga4"]);
    expect(c.shopDefaultConsent).toBe("denied");
    expect(c.allowedOrigins).toEqual([]);
  });

  it("needs admin and ingest tokens of at least 16 characters", () => {
    expect(() => loadConfig({})).toThrow(/ADMIN_TOKEN, INGEST_TOKEN/);
    expect(() => loadConfig({ ...base, INGEST_TOKEN: "short" })).toThrow(
      /INGEST_TOKEN must be at least 16 characters/,
    );
  });

  it("lists every missing credential for the destinations that are on", () => {
    expect(() => loadConfig({ ...base, SEND_MODE: "live" })).toThrow(
      "SEND_MODE=live needs: META_PIXEL_ID, META_ACCESS_TOKEN, GOOGLE_CUSTOMER_ID, GOOGLE_CONVERSION_ACTION, GOOGLE_DEVELOPER_TOKEN, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN, GA4_MEASUREMENT_ID, GA4_API_SECRET",
    );
    const onlyMeta = loadConfig({ ...base, ...meta, SEND_MODE: "live", DESTINATIONS: "meta" });
    expect(onlyMeta.destinations).toEqual(["meta"]);
    expect(onlyMeta.destination.googleCustomerId).toBe("");
  });

  it("normalizes the Google customer ID and rejects unknown destinations and modes", () => {
    const c = loadConfig({ ...base, ...google, SEND_MODE: "live", DESTINATIONS: "google" });
    expect(c.destination.googleCustomerId).toBe("1234567890");
    expect(() => loadConfig({ ...base, DESTINATIONS: "meta,tiktok" })).toThrow(
      /Unknown destination: tiktok/,
    );
    expect(() => loadConfig({ ...base, SEND_MODE: "prod" })).toThrow(/SEND_MODE must be/);
  });

  it("test mode validates without recording: Meta test events, Google validateOnly, GA4 debug", () => {
    expect(() => loadConfig({ ...base, ...meta, ...google, ...ga4, SEND_MODE: "test" })).toThrow(
      /SEND_MODE=test needs: META_TEST_EVENT_CODE/,
    );
    const c = loadConfig({
      ...base,
      ...meta,
      ...google,
      ...ga4,
      SEND_MODE: "test",
      META_TEST_EVENT_CODE: "TEST123",
    });
    expect(c.destination).toMatchObject({
      metaTestEventCode: "TEST123",
      googleValidateOnly: true,
      ga4Debug: true,
    });
  });

  it("refuses a Meta test code in live mode, where it would hide real conversions", () => {
    expect(() =>
      loadConfig({
        ...base,
        ...meta,
        SEND_MODE: "live",
        DESTINATIONS: "meta",
        META_TEST_EVENT_CODE: "T",
      }),
    ).toThrow(/remove META_TEST_EVENT_CODE/);
  });

  it("accepts only bare https origins, or http on localhost", () => {
    const c = loadConfig({
      ...base,
      ALLOWED_ORIGINS: "https://shop.example, https://www.shop.example ,http://localhost:5173",
    });
    expect(c.allowedOrigins).toEqual([
      "https://shop.example",
      "https://www.shop.example",
      "http://localhost:5173",
    ]);
    for (const bad of ["http://shop.example", "https://shop.example/", "*", "shop.example"]) {
      expect(() => loadConfig({ ...base, ALLOWED_ORIGINS: bad })).toThrow(/ALLOWED_ORIGINS/);
    }
  });

  it("reads the shop consent default and leaves unset webhooks off", () => {
    expect(loadConfig({ ...base, SHOP_DEFAULT_CONSENT: "granted" }).shopDefaultConsent).toBe(
      "granted",
    );
    expect(() => loadConfig({ ...base, SHOP_DEFAULT_CONSENT: "yes" })).toThrow(
      /SHOP_DEFAULT_CONSENT/,
    );
    const c = loadConfig(base);
    expect([c.shopifySecret, c.wooSecret, c.hubspotSecret, c.salesforceSecret]).toEqual([
      "",
      "",
      "",
      "",
    ]);
  });
});
