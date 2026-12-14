import { describe, expect, it } from "vitest";
import { consentDecision } from "../src/consent.js";
import { DedupStore } from "../src/dedup.js";

describe("DedupStore", () => {
  const H = 3600;

  it("lets the first copy through and stops a second within the window", () => {
    const store = new DedupStore(":memory:", 48);
    expect(store.isDuplicate("evt_1", "Purchase", 1000)).toBe(false);
    expect(store.isDuplicate("evt_1", "Purchase", 1000 + 47 * H)).toBe(true);
  });

  it("treats the same id outside the window as new", () => {
    const store = new DedupStore(":memory:", 48);
    store.isDuplicate("evt_1", "Purchase", 1000);
    expect(store.isDuplicate("evt_1", "Purchase", 1000 + 49 * H)).toBe(false);
  });

  it("keys on event name and id together, like Meta", () => {
    const store = new DedupStore(":memory:", 48);
    store.isDuplicate("evt_1", "Lead", 1000);
    expect(store.isDuplicate("evt_1", "Purchase", 1000)).toBe(false);
  });

  it("counts a copy that arrives first with a later timestamp", () => {
    const store = new DedupStore(":memory:", 48);
    store.isDuplicate("evt_1", "Purchase", 5000);
    expect(store.isDuplicate("evt_1", "Purchase", 4000)).toBe(true);
  });
});

describe("consentDecision", () => {
  const granted = { ad_storage: "granted", ad_user_data: "granted" } as const;

  it("sends to every destination with full consent", () => {
    for (const d of ["meta", "google", "ga4"] as const) {
      expect(consentDecision(granted, d).send).toBe(true);
    }
  });

  it("blocks ad platforms when ad_user_data is denied", () => {
    const c = { ad_storage: "granted", ad_user_data: "denied" } as const;
    expect(consentDecision(c, "meta")).toEqual({ send: false, reason: "ad_user_data denied" });
    expect(consentDecision(c, "google").send).toBe(false);
  });

  it("still sends to GA4, which carries the consent flags itself", () => {
    const c = { ad_storage: "denied", ad_user_data: "denied" } as const;
    expect(consentDecision(c, "ga4").send).toBe(true);
  });
});
