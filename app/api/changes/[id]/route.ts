import { denied, requireMember } from "@/lib/access";
import { NextRequest, NextResponse } from "next/server";
import { setStatus } from "@/lib/changes-store.mjs";

import { pool } from "@/lib/db";

export const runtime = "nodejs";

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const member = await requireMember("editor");
  if (denied(member)) return member;
  const { user } = member;
  const { id } = await context.params;
  const { status } = await request.json().catch(() => ({}));
  if (!/^\d+$/.test(id) || !["approved", "rejected", "applied"].includes(status)) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  try {
    return NextResponse.json({ change: await setStatus(pool, Number(id), status, user.id) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Update failed" }, { status: 409 });
  }
}
