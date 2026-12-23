import { denied, requireMember } from "@/lib/access";
import { NextRequest, NextResponse } from "next/server";
import { createBatch, listChanges } from "@/lib/changes-store.mjs";

import { pool } from "@/lib/db";
import { loadPlanner } from "@/lib/planner";
import { checkAmounts, scoreSplit } from "@/lib/planner-core.mjs";

export const runtime = "nodejs";

export async function GET() {
  const member = await requireMember("viewer");
  if (denied(member)) return member;
  return NextResponse.json({ changes: await listChanges(pool) });
}

/**
 * Saves budget changes as proposals. Without `amounts` it saves the planner's recommendation; with them, a split
 * a person chose. Either way campaigns, current spend and expected results come from the server's plan.
 */
export async function POST(request: NextRequest) {
  const member = await requireMember("editor");
  if (denied(member)) return member;
  const { user } = member;
  const body = await request.json().catch(() => ({}));
  const include = typeof body.include === "string" ? body.include.slice(0, 200) : null;
  const data = await loadPlanner({ include });
  if (data.needsSetup || !data.plan.ok) return NextResponse.json({ error: "There is no plan to propose" }, { status: 400 });
  const plan = data.plan;
  let amounts: Record<string, number>;
  if (body.amounts && typeof body.amounts === "object") {
    try { amounts = checkAmounts(plan.units, body.amounts); }
    catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Check the amounts" }, { status: 400 }); }
  } else {
    if (!plan.confident) return NextResponse.json({ error: "The planner does not recommend a move right now" }, { status: 400 });
    amounts = Object.fromEntries(plan.units.map(u => [u.id, u.recommended]));
  }
  const cents = (v: number) => Math.round(v * 100) / 100;
  const items = plan.units
    .map((unit, j) => ({ unit, meta: data.units[j], to: amounts[unit.id] ?? unit.current }))
    .filter(({ unit, to }) => Math.abs(to - unit.current) >= 0.01 * unit.current)
    .map(({ unit, meta, to }) => ({ provider: meta.provider, accountId: meta.accountId, campaignId: meta.campaignId, campaignName: meta.name, from: cents(unit.current), to: cents(to) }));
  if (!items.length) return NextResponse.json({ error: "Nothing to change" }, { status: 400 });
  const note = typeof body.note === "string" ? body.note.slice(0, 500) : null;
  const batch = await createBatch(pool, user.id, items, { currency: data.currency, gain: scoreSplit(plan.units, amounts), note });
  return NextResponse.json({ batch, count: items.length });
}
