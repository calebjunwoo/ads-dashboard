import { NextRequest, NextResponse } from "next/server";
import { currentUser } from "@/lib/connections";
import { pool } from "@/lib/db";
import { saveRates } from "@/lib/metrics-store.mjs";

export const runtime = "nodejs";

/** Manual exchange rates. Each applies from its date until a newer manual rate for the same pair. */
export async function GET() {
  if (!(await currentUser())) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const { rows } = await pool.query("SELECT to_char(date, 'YYYY-MM-DD') AS date, base, quote, rate::float8 AS rate FROM fx_rates WHERE source = 'manual' ORDER BY date DESC LIMIT 100");
  return NextResponse.json({ rates: rows });
}

export async function POST(request: NextRequest) {
  if (!(await currentUser())) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  try {
    const body = await request.json();
    const base = String(body.from || "").toUpperCase();
    const quote = String(body.to || "").toUpperCase();
    const rate = Number(body.rate);
    const date = String(body.date || "");
    const known = Intl.supportedValuesOf("currency");
    if (!known.includes(base) || !known.includes(quote) || base === quote) throw new Error("Choose two different currencies");
    if (!(rate > 0) || !Number.isFinite(rate)) throw new Error("The rate must be a positive number");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Choose the date the rate starts");
    await saveRates(pool, [{ date, base, quote, rate, source: "manual" }]);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid rate" }, { status: 400 });
  }
}
