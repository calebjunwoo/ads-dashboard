import { NextRequest, NextResponse } from "next/server";
import { denied, requireMember } from "@/lib/access";
import { pool } from "@/lib/db";
import { savePayments } from "@/lib/ideas-store.mjs";
import { hashWith, parsePayments } from "@/lib/payments-core.mjs";
import { instanceSettings } from "@/lib/sync";

export const runtime = "nodejs";
const MAX_BYTES = 4_000_000; // Vercel refuses request bodies above 4.5 MB

/** A CSV of payments. Customers are hashed while it is read; the file is not kept. */
export async function POST(request: NextRequest) {
  const member = await requireMember("editor");
  if (denied(member)) return member;
  const text = await request.text();
  if (Buffer.byteLength(text) > MAX_BYTES) return NextResponse.json({ error: "The file is over 4 MB. Split it by month." }, { status: 413 });
  const settings = await instanceSettings(), key = process.env.ADS_TOKEN_ENCRYPTION_KEY;
  if (!settings) return NextResponse.json({ error: "Choose the workspace currency first" }, { status: 400 });
  if (!key) return NextResponse.json({ error: "ADS_TOKEN_ENCRYPTION_KEY is not set, so customers cannot be hashed" }, { status: 500 });
  let parsed;
  try { parsed = parsePayments(text, { hash: hashWith(key), currency: settings.currency }); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not read the file" }, { status: 400 }); }
  if (!parsed.rows.length) return NextResponse.json({ error: `No usable lines. ${parsed.skipped[0] ? `Line ${parsed.skipped[0].line}: ${parsed.skipped[0].reason}.` : ""}` }, { status: 400 });
  await savePayments(pool, "upload", parsed.rows);
  return NextResponse.json({ payments: parsed.rows.length, withIdea: parsed.rows.filter(r => r.ideaId).length, skipped: parsed.skipped.length, firstSkipped: parsed.skipped.slice(0, 5), ignored: parsed.ignored });
}

/** Removes uploads only; payments from the tracking server stay. */
export async function DELETE() {
  const member = await requireMember("owner");
  if (denied(member)) return member;
  const { rowCount } = await pool.query("DELETE FROM payments WHERE source = 'upload'");
  return NextResponse.json({ deleted: rowCount });
}
