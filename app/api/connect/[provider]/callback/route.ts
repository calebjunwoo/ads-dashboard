import { NextRequest, NextResponse } from "next/server";
import { callbackUser, getConnection, storeConnection, type GoogleCredentials } from "@/lib/connections";
import type { Provider } from "@/lib/ads-core.mjs";

export const runtime = "nodejs";

function appUrl(request: NextRequest) {
  return process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin;
}

export async function GET(request: NextRequest, context: { params: Promise<{ provider: string }> }) {
  const { provider: rawProvider } = await context.params;
  if (rawProvider !== "google" && rawProvider !== "meta" && rawProvider !== "ga4") return NextResponse.json({ error: "Unknown provider" }, { status: 404 });
  const provider = rawProvider as Provider | "ga4";
  const url = request.nextUrl;
  try {
    if (url.searchParams.has("error")) throw new Error(url.searchParams.get("error_description") || url.searchParams.get("error") || "Connection was cancelled");
    const user = await callbackUser(provider, url.searchParams.get("state"));
    const code = url.searchParams.get("code");
    if (!code) throw new Error("OAuth provider did not return an authorization code");
    const redirectUri = `${appUrl(request)}/api/connect/${provider}/callback`;

    if (provider === "google" || provider === "ga4") {
      const response = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ code, client_id: process.env.GOOGLE_CLIENT_ID || "", client_secret: process.env.GOOGLE_CLIENT_SECRET || "", redirect_uri: redirectUri, grant_type: "authorization_code" }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error_description || body.error || "Google token exchange failed");
      let refreshToken = body.refresh_token as string | undefined;
      if (!refreshToken) refreshToken = (await getConnection<GoogleCredentials>(user.id, provider))?.credentials.refreshToken;
      if (!refreshToken) throw new Error("Google did not return a refresh token. Remove the existing app permission from your Google Account and connect again.");
      await storeConnection(user.id, provider, { refreshToken });
    } else {
      const shortUrl = new URL(`https://graph.facebook.com/${process.env.META_GRAPH_VERSION || "v27.0"}/oauth/access_token`);
      shortUrl.search = new URLSearchParams({ client_id: process.env.META_APP_ID || "", client_secret: process.env.META_APP_SECRET || "", redirect_uri: redirectUri, code }).toString();
      const shortResponse = await fetch(shortUrl);
      const shortBody = await shortResponse.json();
      if (!shortResponse.ok) throw new Error(shortBody.error?.message || "Meta token exchange failed");
      const longUrl = new URL(`https://graph.facebook.com/${process.env.META_GRAPH_VERSION || "v27.0"}/oauth/access_token`);
      longUrl.search = new URLSearchParams({ grant_type: "fb_exchange_token", client_id: process.env.META_APP_ID || "", client_secret: process.env.META_APP_SECRET || "", fb_exchange_token: shortBody.access_token }).toString();
      const longResponse = await fetch(longUrl);
      const longBody = await longResponse.json();
      if (!longResponse.ok) throw new Error(longBody.error?.message || "Meta long-lived token exchange failed");
      const expiresAt = Date.now() + Number(longBody.expires_in || shortBody.expires_in || 0) * 1000;
      await storeConnection(user.id, "meta", { accessToken: longBody.access_token || shortBody.access_token, expiresAt }, expiresAt ? new Date(expiresAt) : undefined);
    }
    return NextResponse.redirect(new URL(`/dashboard?connected=${provider}`, appUrl(request)));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not connect account";
    return NextResponse.redirect(new URL(`/dashboard?connect_error=${encodeURIComponent(message)}`, appUrl(request)));
  }
}
