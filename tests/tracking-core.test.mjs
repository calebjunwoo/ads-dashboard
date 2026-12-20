import assert from "node:assert/strict";
import test from "node:test";
import { summarizeTracking } from "../lib/tracking-core.mjs";

const row = (day, destination, delivered, blocked = 0, failed = 0, skipped = 0) => ({ day, destination, delivered, blocked, failed, skipped });
const status = (over = {}) => ({
  mode: "live", destinations: ["meta", "google", "ga4"], inputs: ["server", "shopify"], deadLetters: 0, received: 0, duplicates: 0,
  days: [row("2026-12-13", "meta", 50), row("2026-12-20", "meta", 90, 10), row("2026-12-20", "google", 80, 10, 10), row("2026-12-21", "ga4", 100)],
  ...over,
});

test("adds up the last 7 days per destination with the share blocked by consent", () => {
  const s = summarizeTracking(status(), "2026-12-21");
  assert.deepEqual(s.destinations, [
    { destination: "meta", label: "Meta", delivered: 90, blocked: 10, failed: 0, skipped: 0, blockedShare: 0.1, failedShare: 0 },
    { destination: "google", label: "Google Ads", delivered: 80, blocked: 10, failed: 10, skipped: 0, blockedShare: 0.1, failedShare: 0.1 },
    { destination: "ga4", label: "GA4", delivered: 100, blocked: 0, failed: 0, skipped: 0, blockedShare: 0, failedShare: 0 },
  ]);
  assert.equal(s.lastDay, "2026-12-21");
});

test("warns about failures, waiting dead letters and silence, and says when it is not live", () => {
  const s = summarizeTracking(status({ deadLetters: 4 }), "2026-12-21");
  assert.deepEqual(s.warnings, [
    "4 deliveries failed and are waiting. Fix the cause, then send them again.",
    "Google Ads rejected 10% of events in the last 7 days.",
  ]);
  const quiet = summarizeTracking(status({ days: [row("2026-12-18", "meta", 5)] }), "2026-12-21");
  assert.ok(quiet.warnings.includes("No events since 2026-12-18. Check the site tag and the shop webhooks."));
  assert.equal(summarizeTracking(status({ days: [] }), "2026-12-21").warnings.at(-1), "No events yet.");
  assert.equal(summarizeTracking(status({ mode: "test" }), "2026-12-21").warnings[0], "Test mode: the platforms check events but do not count them.");
  assert.equal(summarizeTracking(status({ mode: "mock" }), "2026-12-21").warnings[0], "Mock mode: nothing is sent to the platforms.");
});

test("a destination with no traffic has no shares instead of dividing by zero", () => {
  const s = summarizeTracking(status({ days: [row("2026-12-21", "meta", 3)] }), "2026-12-21");
  assert.deepEqual(s.destinations.find(d => d.destination === "ga4"), { destination: "ga4", label: "GA4", delivered: 0, blocked: 0, failed: 0, skipped: 0, blockedShare: null, failedShare: null });
});
