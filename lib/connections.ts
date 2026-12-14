import { timingSafeEqual } from "node:crypto";
import { cookies, headers } from "next/headers";
import { pool } from "@/lib/db";
import { createOAuthState as makeOAuthState, decryptSecret, encryptSecret, verifyOAuthState, type Provider } from "@/lib/ads-core.mjs";

export type GoogleCredentials = { refreshToken: string };
export type ShopifyCredentials = { shop: string; accessToken: string };
export type ConnectionKind = Provider | "ga4" | "shopify";
export type MetaCredentials = { accessToken: string; expiresAt: number };

export async function currentUser() {
  const requestHeaders = await headers();
  const cookie = requestHeaders.get("cookie") || "";
  if (!/(?:^|;\s*)(?:__Secure-)?better-auth\.session_token(?:\.\d+)?=/.test(cookie)) return null;
  // Authentication is unavailable until configured. Never invent a fallback secret.
  if (!process.env.BETTER_AUTH_SECRET || !process.env.DATABASE_URL) return null;
  const { auth } = await import("@/lib/auth");
  const session = await auth.api.getSession({ headers: requestHeaders });
  return session?.user ?? null;
}

export async function getConnection<T>(userId: string, provider: ConnectionKind) {
  const result = await pool.query<{ token_ciphertext: string; token_expires_at: Date | null }>(
    "SELECT token_ciphertext, token_expires_at FROM ad_connections WHERE user_id = $1 AND provider = $2",
    [userId, provider],
  );
  const row = result.rows[0];
  if (!row) return null;
  return { credentials: decryptSecret<T>(row.token_ciphertext), expiresAt: row.token_expires_at };
}

export async function storeConnection(userId: string, provider: ConnectionKind, credentials: GoogleCredentials | MetaCredentials | ShopifyCredentials, expiresAt?: Date) {
  const encrypted = encryptSecret(credentials);
  await pool.query(
    `INSERT INTO ad_connections (user_id, provider, token_ciphertext, token_expires_at, connected_at, updated_at)
     VALUES ($1, $2, $3, $4, now(), now())
     ON CONFLICT (user_id, provider) DO UPDATE SET token_ciphertext = EXCLUDED.token_ciphertext,
       token_expires_at = EXCLUDED.token_expires_at, updated_at = now()`,
    [userId, provider, encrypted, expiresAt || null],
  );
}

export async function callbackUser(provider: Provider | "ga4", returnedState: string | null) {
  const cookieStore = await cookies();
  const cookieState = cookieStore.get(`ads_oauth_${provider}`)?.value;
  cookieStore.set({ name: `ads_oauth_${provider}`, value: "", httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/connect", maxAge: 0 });
  if (!returnedState || !cookieState || !safeEqual(returnedState, cookieState)) throw new Error("Sign-in state did not match. Start the connection again.");
  const user = await currentUser();
  if (!user) throw new Error("Your app session expired. Sign in and connect the account again.");
  if (!verifyOAuthState(returnedState, { provider, userId: user.id, secret: process.env.BETTER_AUTH_SECRET || "" })) throw new Error("OAuth state expired or belongs to a different user.");
  return user;
}

function safeEqual(a: string, b: string) {
  const left = Buffer.from(a); const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function createOAuthState(provider: Provider | "ga4", userId: string) {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error("BETTER_AUTH_SECRET is missing");
  return makeOAuthState(provider, userId, secret);
}
