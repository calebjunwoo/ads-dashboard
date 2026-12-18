import { denied, requireMember } from "@/lib/access";
import { NextRequest, NextResponse } from "next/server";

import { encryptSecret } from "@/lib/ads-core.mjs";
import { pool } from "@/lib/db";
import { reportSettings } from "@/lib/report";
import { listCurrencies, listTimeZones, validateSettings } from "@/lib/settings-core.mjs";
import { instanceSettings } from "@/lib/sync";

export const runtime = "nodejs";

export async function GET() {
  const member = await requireMember("viewer");
  if (denied(member)) return member;
  return NextResponse.json({ settings: await instanceSettings(), report: await reportSettings(), currencies: listCurrencies(), timeZones: listTimeZones() });
}

export async function PUT(request: NextRequest) {
  const member = await requireMember("owner");
  if (denied(member)) return member;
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
    const emails = Array.isArray(body.reportEmails) ? body.reportEmails.map((e: unknown) => String(e).trim().toLowerCase()).filter(Boolean) : null;
    if (emails) {
      if (emails.length > 20 || emails.some((e: string) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))) throw new Error("Report recipients must be up to 20 valid email addresses");
      await pool.query("UPDATE instance_settings SET report_emails = $1 WHERE id", [emails]);
    }
    if (typeof body.workspaceName === "string") await pool.query("UPDATE instance_settings SET workspace_name = $1 WHERE id", [body.workspaceName.trim().slice(0, 80) || null]);
    if (typeof body.slackWebhook === "string" && body.slackWebhook.trim()) {
      const url = body.slackWebhook.trim();
      if (!/^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]+$/.test(url)) throw new Error("Paste a Slack incoming webhook URL (https://hooks.slack.com/services/…)");
      await pool.query("UPDATE instance_settings SET report_slack_ciphertext = $1 WHERE id", [encryptSecret(url)]);
    }
    if (body.slackWebhook === null) await pool.query("UPDATE instance_settings SET report_slack_ciphertext = NULL WHERE id");
    return NextResponse.json({ settings: { currency, timeZone, monthlyBudget, minSpend } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid settings" }, { status: 400 });
  }
}
