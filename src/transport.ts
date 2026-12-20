import type { Destination } from "./consent.js";
import type { Transport } from "./delivery.js";

const SHAPES: Record<Destination, (body: unknown) => boolean> = {
  meta: (b) => Array.isArray((b as { data?: unknown })?.data),
  google: (b) => Array.isArray((b as { conversions?: unknown })?.conversions),
  ga4: (b) => Array.isArray((b as { events?: unknown })?.events),
};

/** Stands in for the three platforms. Checks the body shape and fails at the given rates. */
export function createMockTransport(opts: {
  failRate: number;
  rateLimitRate: number;
  random?: () => number;
}): Transport {
  const random = opts.random ?? Math.random;
  return async (req) => {
    const draw = random();
    if (draw < opts.failRate) return { status: 503 };
    if (draw < opts.failRate + opts.rateLimitRate) return { status: 429, retryAfterSec: 1 };
    if (!SHAPES[req.destination](req.body)) return { status: 400 };
    return { status: req.destination === "ga4" ? 204 : 200 };
  };
}

export type Credentials = {
  metaAccessToken?: string;
  googleDeveloperToken?: string;
  /** A fixed token, or a function that returns a fresh one (see google-auth.ts). */
  googleAccessToken?: string | (() => Promise<string>);
  googleLoginCustomerId?: string;
  ga4ApiSecret?: string;
};

type FetchFn = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<Response>;

/** Real HTTP. Credentials go in headers or the query string, never in the stored request body. */
export function createHttpTransport(creds: Credentials, fetchFn: FetchFn = fetch): Transport {
  return async (req) => {
    const headers: Record<string, string> = { "content-type": "application/json" };
    let url = req.url;
    if (req.destination === "meta") {
      if (!creds.metaAccessToken) throw new Error("meta credentials missing");
      headers.authorization = `Bearer ${creds.metaAccessToken}`;
    } else if (req.destination === "google") {
      if (!creds.googleDeveloperToken || !creds.googleAccessToken) {
        throw new Error("google credentials missing");
      }
      headers["developer-token"] = creds.googleDeveloperToken;
      const token =
        typeof creds.googleAccessToken === "function"
          ? await creds.googleAccessToken()
          : creds.googleAccessToken;
      headers.authorization = `Bearer ${token}`;
      if (creds.googleLoginCustomerId) headers["login-customer-id"] = creds.googleLoginCustomerId;
    } else {
      if (!creds.ga4ApiSecret) throw new Error("ga4 credentials missing");
      url = `${url}&api_secret=${encodeURIComponent(creds.ga4ApiSecret)}`;
    }
    const res = await fetchFn(url, { method: "POST", headers, body: JSON.stringify(req.body) });
    if (res.ok && (req.destination === "google" || url.includes("/debug/mp/"))) {
      // Both report rejected rows inside a 200. Only codes go into the error, never values.
      const data = (await res.json().catch(() => ({}))) as {
        partialFailureError?: { code?: number };
        validationMessages?: { fieldPath?: string; validationCode?: string }[];
      };
      if (req.destination === "google" && data.partialFailureError) {
        return {
          status: 422,
          error: `google partial failure (code ${data.partialFailureError.code ?? "?"})`,
        };
      }
      const first = data.validationMessages?.[0];
      if (first) {
        return {
          status: 422,
          error: `ga4 validation: ${first.validationCode ?? "?"} at ${first.fieldPath ?? "?"}`,
        };
      }
      return { status: res.status };
    }
    const retryAfter = Number(res.headers.get("retry-after"));
    return Number.isFinite(retryAfter) && retryAfter > 0
      ? { status: res.status, retryAfterSec: retryAfter }
      : { status: res.status };
  };
}
