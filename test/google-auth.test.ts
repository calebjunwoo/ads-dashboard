import { describe, expect, it } from "vitest";
import { createGoogleTokenProvider } from "../src/google-auth.js";

describe("Google access tokens", () => {
  it("trades the refresh token, reuses the token until a minute before expiry, then refreshes", async () => {
    let now = 0;
    const calls: string[] = [];
    let n = 0;
    const fetchFn = async (url: string, init: { body: string }) => {
      calls.push(`${url} ${init.body}`);
      n++;
      return new Response(JSON.stringify({ access_token: `tok${n}`, expires_in: 3600 }), {
        status: 200,
      });
    };
    const token = createGoogleTokenProvider(
      { clientId: "cid", clientSecret: "cs", refreshToken: "rt" },
      fetchFn,
      () => now,
    );
    expect(await token()).toBe("tok1");
    now = 3_000_000;
    expect(await token()).toBe("tok1");
    now = 3_541_000;
    expect(await token()).toBe("tok2");
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain("https://oauth2.googleapis.com/token");
    expect(calls[0]).toContain("grant_type=refresh_token");
  });

  it("shares one refresh between concurrent callers", async () => {
    let n = 0;
    const fetchFn = async () => {
      n++;
      await new Promise((r) => setTimeout(r, 5));
      return new Response(JSON.stringify({ access_token: "t", expires_in: 3600 }));
    };
    const token = createGoogleTokenProvider(
      { clientId: "a", clientSecret: "b", refreshToken: "c" },
      fetchFn,
      () => 0,
    );
    await Promise.all([token(), token(), token()]);
    expect(n).toBe(1);
  });

  it("fails with Google's error code and never the secrets", async () => {
    const fetchFn = async () =>
      new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 });
    const token = createGoogleTokenProvider(
      { clientId: "cid", clientSecret: "very-secret", refreshToken: "refresh-secret" },
      fetchFn,
      () => 0,
    );
    const err = await token().catch((e: Error) => e.message);
    expect(err).toBe("Google token refresh failed: 400 invalid_grant");
    expect(err).not.toMatch(/secret/);
  });
});
