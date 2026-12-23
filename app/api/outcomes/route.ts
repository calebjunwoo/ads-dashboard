import { NextRequest, NextResponse } from "next/server";
import { denied, requireMember } from "@/lib/access";
import { pool } from "@/lib/db";
import { saveOutcomes } from "@/lib/metrics-store.mjs";
import { parseOutcomes } from "@/lib/outcomes-core.mjs";

export const runtime = "nodejs";
const MAX_BYTES = 4_000_000; // Vercel refuses request bodies above 4.5 MB

/** A CSV of leads or trials. Only daily totals per campaign are stored; the file itself is not. */
export async function POST(request: NextRequest) {
  const member = await requireMember("editor");
  if (denied(member)) return member;
  const text = await request.text();
  if (Buffer.byteLength(text) > MAX_BYTES) return NextResponse.json({ error: "The file is over 4 MB. Split it by month, or upload daily totals." }, { status: 413 });
  let parsed;
  try { parsed = parseOutcomes(text); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not read the file" }, { status: 400 }); }
  if (!parsed.rows.length) return NextResponse.json({ error: `No usable lines. ${parsed.skipped[0] ? `Line ${parsed.skipped[0].line}: ${parsed.skipped[0].reason}.` : ""}` }, { status: 400 });
  await saveOutcomes(pool, parsed.rows, member.user.id);
  const total = (k: "conversions" | "customers") => parsed.rows.reduce((s, r) => s + r[k], 0);
  return NextResponse.json({ days: parsed.rows.length, leads: total("conversions"), customers: total("customers"), skipped: parsed.skipped.length, firstSkipped: parsed.skipped.slice(0, 5), ignored: parsed.ignored });
}

export async function DELETE() {
  const member = await requireMember("owner");
  if (denied(member)) return member;
  const { rowCount } = await pool.query("DELETE FROM campaign_outcomes");
  return NextResponse.json({ deleted: rowCount });
}
