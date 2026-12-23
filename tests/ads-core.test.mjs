import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { assertDateRange, createOAuthState, decryptSecret, encryptSecret, normalizeGoogle, normalizeMeta, verifyOAuthState } from "../lib/ads-core.mjs";

process.env.ADS_TOKEN_ENCRYPTION_KEY = "a".repeat(64);

describe("encrypted ad credentials", () => {
  it("round trips a credential object", () => {
    const original = { refreshToken: "token-example", extra: 42 };
    assert.deepEqual(decryptSecret(encryptSecret(original)), original);
  });
  it("rejects tampered ciphertext", () => {
    const encrypted = encryptSecret({ accessToken: "secret" });
    const [iv, tag, ciphertext] = encrypted.split(".");
    const changed = `${iv}.${tag}.${ciphertext.slice(0, -1)}${ciphertext.endsWith("0") ? "1" : "0"}`;
    assert.throws(() => decryptSecret(changed));
  });
});

describe("platform data normalization", () => {
  it("converts Google cost micros into the common currency model", () => {
    assert.deepEqual(normalizeGoogle([{ segments: { date: "2026-10-01" }, campaign: { name: "Brand" }, metrics: { costMicros: "1250000", impressions: "100", clicks: "8", conversions: "2", conversionsValue: "20" } }]), [{ date: "2026-10-01", campaign: "Brand", platform: "Google Ads", spend: 1.25, impressions: 100, clicks: 8, conversions: 2, revenue: 20 }]);
  });
  it("uses Meta purchases first, then leads as a fallback", () => {
    const rows = normalizeMeta([
      { date_start: "2026-10-01", campaign_name: "Purchase", spend: "9", impressions: "30", clicks: "2", actions: [{ action_type: "purchase", value: "1" }, { action_type: "lead", value: "4" }], action_values: [{ action_type: "purchase", value: "25" }] },
      { date_start: "2026-10-02", campaign_name: "Lead", actions: [{ action_type: "lead", value: "3" }], action_values: [] },
    ]);
    assert.equal(rows[0].conversions, 1); assert.equal(rows[0].revenue, 25); assert.equal(rows[1].conversions, 3);
  });
});

describe("date range validation", () => {
  it("accepts ordered ISO dates", () => assert.doesNotThrow(() => assertDateRange("2026-10-01", "2026-10-31")));
  it("rejects malformed and reversed dates", () => {
    assert.throws(() => assertDateRange("2026/10/01", "2026-10-31"));
    assert.throws(() => assertDateRange("2026-10-31", "2026-10-01"));
    assert.throws(() => assertDateRange("2026-02-30", "2026-03-01"));
  });
});

describe("OAuth state ownership and expiry", () => {
  const secret = "test-secret";
  it("accepts a current state only for the initiating user and provider", () => {
    const now = 1_800_000_000_000;
    const state = createOAuthState("google", "user-a", secret, now);
    assert.equal(verifyOAuthState(state, { provider: "google", userId: "user-a", secret, now: now + 10_000 }), true);
    assert.equal(verifyOAuthState(state, { provider: "google", userId: "user-b", secret, now: now + 10_000 }), false);
    assert.equal(verifyOAuthState(state, { provider: "meta", userId: "user-a", secret, now: now + 10_000 }), false);
    assert.equal(verifyOAuthState(state, { provider: "google", userId: "user-a", secret: "wrong", now: now + 10_000 }), false);
  });
  it("rejects expired state", () => {
    const now = 1_800_000_000_000;
    const state = createOAuthState("meta", "user-a", secret, now);
    assert.equal(verifyOAuthState(state, { provider: "meta", userId: "user-a", secret, now: now + 600_001 }), false);
  });
});

describe("campaign ids", () => {
  it("keeps Google and Meta campaign ids so renamed campaigns stay one row", () => {
    const g = normalizeGoogle([{ segments: { date: "2026-12-01" }, campaign: { id: "77", name: "Brand" }, metrics: {} }]);
    const m = normalizeMeta([{ date_start: "2026-12-01", campaign_id: "88", campaign_name: "Prospecting" }]);
    assert.equal(g[0].campaignId, "77");
    assert.equal(m[0].campaignId, "88");
  });
});

describe("account currency", () => {
  it("is carried from Google customer and Meta insights rows", () => {
    assert.equal(normalizeGoogle([{ segments: { date: "2026-12-01" }, customer: { currencyCode: "USD" }, campaign: { id: "1" }, metrics: {} }])[0].currency, "USD");
    assert.equal(normalizeMeta([{ date_start: "2026-12-01", account_currency: "KRW" }])[0].currency, "KRW");
  });
});

describe("Meta conversions", () => {
  it("counts purchases or leads per campaign, never a mix of the two", async () => {
    const { normalizeMeta } = await import("../lib/ads-core.mjs");
    const row = (campaign_id, date_start, actions) => ({ campaign_id, campaign_name: campaign_id, date_start, spend: "1", actions: Object.entries(actions).map(([action_type, value]) => ({ action_type, value: String(value) })) });
    const out = normalizeMeta([row("shop", "2026-12-01", { purchase: 2, lead: 7 }), row("shop", "2026-12-02", { lead: 5 }), row("form", "2026-12-01", { lead: 4 })]);
    assert.deepEqual(out.map(r => r.conversions), [2, 0, 4]);
  });
});
