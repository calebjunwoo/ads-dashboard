import { NextRequest, NextResponse } from "next/server";
import { acceptInvite } from "@/lib/access-store.mjs";
import { currentUser } from "@/lib/connections";
import { pool } from "@/lib/db";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  const { token } = await request.json().catch(() => ({}));
  try {
    return NextResponse.json({ role: await acceptInvite(pool, String(token || ""), { id: user.id, email: user.email }) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not accept the invite" }, { status: 400 });
  }
}
