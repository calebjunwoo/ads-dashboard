import { NextRequest, NextResponse } from "next/server";
import { denied, requireMember } from "@/lib/access";
import { pool } from "@/lib/db";
import { MODELS, validateEconomics } from "@/lib/economics-core.mjs";
import { instanceSettings } from "@/lib/sync";

export const runtime = "nodejs";

export async function GET() {
  const member = await requireMember("viewer");
  if (denied(member)) return member;
  const settings = await instanceSettings();
  const { rows } = await pool.query<{ leads: number; campaigns: number; first: string | null; last: string | null; uploaded: string | null }>(
    `SELECT coalesce(sum(conversions), 0)::float8 AS leads, count(DISTINCT campaign)::int AS campaigns, to_char(min(date), 'YYYY-MM-DD') AS first,
            to_char(max(date), 'YYYY-MM-DD') AS last, max(uploaded_at)::text AS uploaded FROM campaign_outcomes`);
  return NextResponse.json({ economics: settings?.economics ?? null, currency: settings?.currency ?? null, models: MODELS, outcomes: rows[0] });
}

export async function PUT(request: NextRequest) {
  const member = await requireMember("owner");
  if (denied(member)) return member;
  try {
    if (!(await instanceSettings())) throw new Error("Choose the currency and time zone first");
    const e = validateEconomics(await request.json());
    await pool.query(
      `UPDATE instance_settings SET business_model = $1, gross_margin = $2, monthly_revenue = $3, monthly_churn = $4, horizon_months = $5,
         payback_months = $6, qualify_days = $7, customer_days = $8, updated_at = now() WHERE id`,
      [e.model, e.grossMargin, e.monthlyRevenue, e.monthlyChurn, e.horizonMonths, e.paybackMonths, e.qualifyDays, e.customerDays]);
    return NextResponse.json({ economics: e });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not save" }, { status: 400 });
  }
}
