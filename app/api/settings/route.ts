import { NextRequest, NextResponse } from "next/server";
import { currentUser } from "@/lib/connections";
import { pool } from "@/lib/db";
import { listCurrencies, listTimeZones, validateSettings } from "@/lib/settings-core.mjs";
import { instanceSettings } from "@/lib/sync";

export const runtime = "nodejs";

export async function GET() {
  if (!(await currentUser())) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  return NextResponse.json({ settings: await instanceSettings(), currencies: listCurrencies(), timeZones: listTimeZones() });
}

export async function PUT(request: NextRequest) {
  if (!(await currentUser())) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  try {
    const { currency, timeZone } = validateSettings(await request.json());
    await pool.query(
      `INSERT INTO instance_settings (id, currency, time_zone) VALUES (true, $1, $2)
       ON CONFLICT (id) DO UPDATE SET currency = EXCLUDED.currency, time_zone = EXCLUDED.time_zone, updated_at = now()`,
      [currency, timeZone],
    );
    return NextResponse.json({ settings: { currency, timeZone } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid settings" }, { status: 400 });
  }
}
