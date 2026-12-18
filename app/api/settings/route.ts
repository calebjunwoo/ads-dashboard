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
    const body = await request.json();
    const { currency, timeZone } = validateSettings(body);
    const optional = (v: unknown, name: string) => {
      if (v === null || v === undefined || v === "") return null;
      const x = Number(v);
      if (!Number.isFinite(x) || x < 0) throw new Error(`${name} must be a positive number`);
      return x;
    };
    const monthlyBudget = optional(body.monthlyBudget, "Monthly budget");
    const minSpend = optional(body.minSpend, "Minimum weekly spend");
    await pool.query(
      `INSERT INTO instance_settings (id, currency, time_zone, monthly_budget, min_spend) VALUES (true, $1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE SET currency = EXCLUDED.currency, time_zone = EXCLUDED.time_zone,
         monthly_budget = EXCLUDED.monthly_budget, min_spend = EXCLUDED.min_spend, updated_at = now()`,
      [currency, timeZone, monthlyBudget || null, minSpend],
    );
    return NextResponse.json({ settings: { currency, timeZone, monthlyBudget, minSpend } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid settings" }, { status: 400 });
  }
}
