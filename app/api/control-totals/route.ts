import { NextRequest, NextResponse } from "next/server";
import { denied, requireMember } from "@/lib/access";
import { pool } from "@/lib/db";
import { saveControlTotal } from "@/lib/ideas-store.mjs";

export const runtime = "nodejs";

/** A month's total read off Ads Manager, Google Ads or the payment provider. An empty amount removes it. */
export async function PUT(request: NextRequest) {
  const member = await requireMember("editor");
  if (denied(member)) return member;
  try {
    const { month, kind, accountId, amount } = await request.json();
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("Choose a month");
    if (!["google", "meta", "payments"].includes(kind) || typeof accountId !== "string" || !accountId || accountId.length > 60) throw new Error("Choose what the total is for");
    const value = amount === "" || amount == null ? null : Number(String(amount).replace(/[,\s]/g, ""));
    if (value != null && (!Number.isFinite(value) || value < 0 || value >= 1e12)) throw new Error("Enter the amount as a number");
    await saveControlTotal(pool, { month, kind, accountId, amount: value }, member.user.id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not save the total" }, { status: 400 });
  }
}
