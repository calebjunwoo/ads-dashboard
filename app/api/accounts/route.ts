import { NextRequest, NextResponse } from "next/server";
import { digits, listAccounts } from "@/lib/ad-platforms";
import { currentUser } from "@/lib/connections";
import { pool } from "@/lib/db";

export const runtime = "nodejs";

/** Accounts the signed-in user added to the daily sync. */
export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const { rows } = await pool.query(
    "SELECT provider, account_id, name, manager_id, enabled FROM ad_accounts WHERE user_id = $1 ORDER BY provider, name",
    [user.id],
  );
  return NextResponse.json({ accounts: rows });
}

/** Add an account to the daily sync. It must be one the user's own connection can see. */
export async function POST(request: NextRequest) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  try {
    const body = await request.json();
    const provider = body.provider;
    if (provider !== "google" && provider !== "meta") throw new Error("Choose Google Ads or Meta Ads");
    const accountId = digits(String(body.accountId || ""), "Account ID");
    const managerId = body.managerId ? digits(String(body.managerId), "Manager account ID") : null;
    const visible = await listAccounts(user.id, provider);
    const match = visible.find((a: { id: string }) => a.id === accountId);
    if (!match && !managerId) throw new Error("That account is not visible to your connection");
    await pool.query(
      `INSERT INTO ad_accounts (user_id, provider, account_id, name, manager_id) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (provider, account_id) DO UPDATE SET enabled = true, manager_id = EXCLUDED.manager_id
       WHERE ad_accounts.user_id = EXCLUDED.user_id`,
      [user.id, provider, accountId, String(body.name || match?.name || accountId).slice(0, 200), managerId],
    );
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to add account" }, { status: 400 });
  }
}
