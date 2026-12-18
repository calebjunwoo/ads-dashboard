import { denied, requireMember } from "@/lib/access";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createOAuthState } from "@/lib/connections";
import type { Provider } from "@/lib/ads-core.mjs";

export const runtime = "nodejs";

function appUrl(request: NextRequest) {
  return process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin;
}

export async function GET(request: NextRequest, context: { params: Promise<{ provider: string }> }) {
  const { provider: rawProvider } = await context.params;
  if (rawProvider !== "google" && rawProvider !== "meta" && rawProvider !== "ga4") return NextResponse.json({ error: "Unknown provider" }, { status: 404 });
  const provider = rawProvider as Provider | "ga4";
  const viaGoogle = provider !== "meta";
  const member = await requireMember("editor");
  if (denied(member)) return member;
  const { user } = member;
  const clientId = viaGoogle ? process.env.GOOGLE_CLIENT_ID : process.env.META_APP_ID;
  if (!clientId) return NextResponse.json({ error: `${provider} OAuth credentials are not configured` }, { status: 503 });

  const state = createOAuthState(provider, user.id);
  const redirectUri = `${appUrl(request)}/api/connect/${provider}/callback`;
  const authorizeUrl = viaGoogle ? new URL("https://accounts.google.com/o/oauth2/v2/auth") : new URL("https://www.facebook.com/dialog/oauth");
  authorizeUrl.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: provider === "google" ? "https://www.googleapis.com/auth/adwords" : provider === "ga4" ? "https://www.googleapis.com/auth/analytics.readonly" : "ads_read",
    state,
    ...(viaGoogle ? { access_type: "offline", prompt: "consent" } : { auth_type: "rerequest" }),
  }).toString();

  const response = NextResponse.redirect(authorizeUrl);
  response.cookies.set(`ads_oauth_${provider}`, state, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/connect", maxAge: 600,
  });
  return response;
}
