import { describe, expect, it } from "vitest";
import { AUTH, NOW, setup } from "./helpers.js";

const ADMIN = { authorization: "Bearer admin-token" };
const event = (id: string, consent: "granted" | "denied") => ({
  schema_version: 1,
  event_id: id,
  event_name: "Lead",
  event_time: NOW,
  source: "server",
  user: { email: "jane@example.com", ga_client_id: "1.1" },
  consent: { ad_storage: consent, ad_user_data: consent },
});

describe("GET /status", () => {
  it("needs the admin token", async () => {
    const { app } = setup();
    expect((await app.request("/status")).status).toBe(401);
  });

  it("counts outcomes per day and destination, ignores duplicates, and lists the setup without secrets", async () => {
    const { app } = setup([200], {
      status: { mode: "live", destinations: ["meta", "google", "ga4"] },
    });
    const post = (body: unknown) =>
      app.request("/events", { method: "POST", headers: AUTH, body: JSON.stringify(body) });
    await post([event("a", "granted"), event("b", "denied"), event("a", "granted")]);
    const res = await app.request("/status", { headers: ADMIN });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      mode: "live",
      destinations: ["meta", "google", "ga4"],
      inputs: ["server", "shopify", "woo", "hubspot", "salesforce", "browser"],
      deadLetters: 0,
      received: 3,
      duplicates: 1,
    });
    expect(body.days).toEqual([
      { day: "2025-12-14", destination: "ga4", delivered: 2, blocked: 0, skipped: 0, failed: 0 },
      { day: "2025-12-14", destination: "google", delivered: 1, blocked: 1, skipped: 0, failed: 0 },
      { day: "2025-12-14", destination: "meta", delivered: 1, blocked: 1, skipped: 0, failed: 0 },
    ]);
    expect(JSON.stringify(body)).not.toMatch(/s3cret|ingest-token|admin-token/);
  });

  it("counts failures and keeps only the last 30 days", async () => {
    let now = NOW * 1000;
    const { app } = setup([500], { now: () => now });
    await app.request("/events", {
      method: "POST",
      headers: AUTH,
      body: JSON.stringify(event("x", "granted")),
    });
    now += 31 * 86_400_000;
    await app.request("/events", {
      method: "POST",
      headers: AUTH,
      body: JSON.stringify({ ...event("y", "granted"), event_time: Math.floor(now / 1000) }),
    });
    const body = (await (await app.request("/status", { headers: ADMIN })).json()) as {
      days: { day: string; failed: number }[];
      deadLetters: number;
    };
    expect(body.days.map((d) => d.day)).toEqual(["2026-01-14", "2026-01-14", "2026-01-14"]);
    expect(body.days.every((d) => d.failed === 1)).toBe(true);
    expect(body.deadLetters).toBe(6);
  });
});
