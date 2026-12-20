type FetchFn = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<Response>;

/**
 * Google Ads access tokens last about an hour. This trades the refresh token for a new one a
 * minute before the old one expires, and shares one refresh between concurrent requests.
 */
export function createGoogleTokenProvider(
  creds: { clientId: string; clientSecret: string; refreshToken: string },
  fetchFn: FetchFn = fetch,
  now: () => number = Date.now,
): () => Promise<string> {
  let token = "";
  let expiresAt = 0;
  let pending: Promise<string> | null = null;

  async function refresh(): Promise<string> {
    const res = await fetchFn("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        refresh_token: creds.refreshToken,
      }).toString(),
    });
    const data = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
    };
    if (!res.ok || !data.access_token) {
      // Only Google's error code: the response body could echo request values.
      throw new Error(`Google token refresh failed: ${res.status} ${data.error ?? "no token"}`);
    }
    token = data.access_token;
    expiresAt = now() + (data.expires_in ?? 3600) * 1000 - 60_000;
    return token;
  }

  return async () => {
    if (token && now() < expiresAt) return token;
    pending ??= refresh().finally(() => {
      pending = null;
    });
    return pending;
  };
}
