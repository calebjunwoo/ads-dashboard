import { denied, requireMember } from "@/lib/access";
import { NextResponse } from "next/server";

import { listAccounts } from "@/lib/ad-platforms";
import { pool } from "@/lib/db";

export const runtime = "nodejs";

export async function GET() {
  const member = await requireMember("editor");
  if (denied(member)) return member;
  const { user } = member;
  const result = await pool.query<{ provider: string; connected_at: Date }>("SELECT provider, connected_at FROM ad_connections WHERE user_id = $1", [user.id]);
  const connected = new Map(result.rows.map(row => [row.provider, row.connected_at]));
  const response = await Promise.all(["google", "meta"].map(async provider => {
    if (!connected.has(provider)) return { provider, connected: false, connectedAt: null, accounts: [] };
    try {
      const accounts = await listAccounts(user.id, provider as "google" | "meta");
      return { provider, connected: true, connectedAt: connected.get(provider), accounts };
    } catch (error) {
      return { provider, connected: true, connectedAt: connected.get(provider), accounts: [], error: error instanceof Error ? error.message : "Could not load accounts" };
    }
  }));
  return NextResponse.json({ user: { name: user.name, email: user.email }, connections: response });
}
