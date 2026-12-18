import { NextRequest, NextResponse } from "next/server";
import { createBatch, listChanges } from "@/lib/changes-store.mjs";
import { currentUser } from "@/lib/connections";
import { pool } from "@/lib/db";
import { loadPlanner } from "@/lib/planner";

export const runtime = "nodejs";

export async function GET() {
  if (!(await currentUser())) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  return NextResponse.json({ changes: await listChanges(pool) });
}

/** Save the planner's current recommendation as proposed changes. Amounts come from the server's plan, not the browser. */
export async function POST(request: NextRequest) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const data = await loadPlanner();
  if (data.needsSetup || !data.plan.ok) return NextResponse.json({ error: "There is no plan to propose" }, { status: 400 });
  if (!data.plan.confident) return NextResponse.json({ error: "The planner does not recommend a move right now" }, { status: 400 });
  const plan = data.plan;
  const items = plan.units
    .map((u, j) => ({ unit: u, meta: data.units[j] }))
    .filter(({ unit }) => Math.abs(unit.recommended - unit.current) >= 0.01 * unit.current)
    .map(({ unit, meta }) => ({ provider: meta.provider, accountId: meta.accountId, campaignId: meta.campaignId, campaignName: meta.name, from: Math.round(unit.current * 100) / 100, to: Math.round(unit.recommended * 100) / 100 }));
  if (!items.length) return NextResponse.json({ error: "Nothing to change" }, { status: 400 });
  const note = typeof body.note === "string" ? body.note.slice(0, 500) : null;
  const batch = await createBatch(pool, user.id, items, { currency: data.currency, gain: plan.gain, note });
  return NextResponse.json({ batch, count: items.length });
}
