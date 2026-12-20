import { describe, expect, it } from "vitest";
import { createHttpTransport, createMockTransport } from "../src/transport.js";

describe("mock transport", () => {
  it("accepts well-formed requests and rejects a malformed one with 400", async () => {
    const t = createMockTransport({ failRate: 0, rateLimitRate: 0, random: () => 0.5 });
    expect(
      (await t({ destination: "meta", url: "u", body: { data: [{}] }, idempotencyKey: "k" }))
        .status,
    ).toBe(200);
    expect((await t({ destination: "meta", url: "u", body: {}, idempotencyKey: "k" })).status).toBe(
      400,
    );
    expect(
      (
        await t({
          destination: "google",
          url: "u",
          body: { conversions: [{}] },
          idempotencyKey: "k",
        })
      ).status,
    ).toBe(200);
    expect(
      (await t({ destination: "ga4", url: "u", body: { events: [{}] }, idempotencyKey: "k" }))
        .status,
    ).toBe(204);
  });

  it("injects 503 and 429 at the given rates", async () => {
    const draws = [0.05, 0.15, 0.9];
    const t = createMockTransport({
      failRate: 0.1,
      rateLimitRate: 0.1,
      random: () => draws.shift()!,
    });
    const req = {
      destination: "meta" as const,
      url: "u",
      body: { data: [{}] },
      idempotencyKey: "k",
    };
    expect((await t(req)).status).toBe(503);
    expect(await t(req)).toEqual({ status: 429, retryAfterSec: 1 });
    expect((await t(req)).status).toBe(200);
  });
});

describe("http transport", () => {
  it("adds each platform's credentials outside the body and reads Retry-After", async () => {
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const fetchFn = async (url: string, init: { headers: Record<string, string> }) => {
      seen.push({ url, headers: init.headers });
      return new Response(null, { status: 429, headers: { "retry-after": "7" } });
    };
    const t = createHttpTransport(
      {
        metaAccessToken: "MT",
        googleDeveloperToken: "GD",
        googleAccessToken: "GA",
        ga4ApiSecret: "AS",
      },
      fetchFn,
    );
    const r = await t({
      destination: "meta",
      url: "https://graph.facebook.com/v21.0/1/events",
      body: {},
      idempotencyKey: "k",
    });
    expect(r).toEqual({ status: 429, retryAfterSec: 7 });
    await t({
      destination: "google",
      url: "https://googleads.googleapis.com/x",
      body: {},
      idempotencyKey: "k",
    });
    await t({
      destination: "ga4",
      url: "https://www.google-analytics.com/mp/collect?measurement_id=G",
      body: {},
      idempotencyKey: "k",
    });
    expect(seen[0]?.headers.authorization).toBe("Bearer MT");
    expect(seen[1]?.headers).toMatchObject({ "developer-token": "GD", authorization: "Bearer GA" });
    expect(seen[2]?.url).toBe(
      "https://www.google-analytics.com/mp/collect?measurement_id=G&api_secret=AS",
    );
  });

  it("refuses a destination whose credentials are missing", async () => {
    const t = createHttpTransport({}, async () => new Response(null, { status: 200 }));
    await expect(
      t({ destination: "meta", url: "u", body: {}, idempotencyKey: "k" }),
    ).rejects.toThrow(/meta credentials/);
  });
});

describe("errors inside a 200 response", () => {
  const req = (destination: "google" | "ga4" | "meta", url = "https://x.example/?a=1") => ({
    destination,
    url,
    body: {},
    idempotencyKey: "k",
  });
  const creds = {
    metaAccessToken: "MT",
    googleDeveloperToken: "GD",
    googleAccessToken: "GA",
    ga4ApiSecret: "GS",
  };
  const reply = (json: unknown) => async () => new Response(JSON.stringify(json), { status: 200 });

  it("counts a Google partial failure as a failed upload", async () => {
    const t = createHttpTransport(creds, reply({ partialFailureError: { code: 3, message: "x" } }));
    expect(await t(req("google"))).toEqual({
      status: 422,
      error: "google partial failure (code 3)",
    });
    const ok = createHttpTransport(creds, reply({ results: [{}] }));
    expect(await ok(req("google"))).toEqual({ status: 200 });
  });

  it("counts GA4 validation messages as a failure", async () => {
    const debug = "https://www.google-analytics.com/debug/mp/collect?measurement_id=G-X";
    const bad = createHttpTransport(
      creds,
      reply({ validationMessages: [{ fieldPath: "events", validationCode: "NAME_INVALID" }] }),
    );
    expect(await bad(req("ga4", debug))).toEqual({
      status: 422,
      error: "ga4 validation: NAME_INVALID at events",
    });
    const good = createHttpTransport(creds, reply({ validationMessages: [] }));
    expect(await good(req("ga4", debug))).toEqual({ status: 200 });
  });
});
