import { decryptSecret } from "@/lib/ads-core.mjs";
import { pool } from "@/lib/db";
import { loadDiagnosis } from "@/lib/diagnosis";
import { loadOverview } from "@/lib/overview";
import { loadPlanner } from "@/lib/planner";
import { buildReport, isoWeek, shouldSend } from "@/lib/report-core.mjs";
import { redact, todayIn } from "@/lib/sync-core.mjs";

type ReportSettings = { workspaceName: string | null; emails: string[]; slack: boolean; timeZone: string };

export async function reportSettings(): Promise<ReportSettings | null> {
  const { rows } = await pool.query("SELECT workspace_name, report_emails, report_slack_ciphertext IS NOT NULL AS slack, time_zone FROM instance_settings WHERE id");
  const r = rows[0];
  return r ? { workspaceName: r.workspace_name, emails: r.report_emails ?? [], slack: r.slack, timeZone: r.time_zone } : null;
}

/** Builds this week's report from the same loaders the pages use. */
export async function composeReport() {
  const [overview, diagnosis, planner, settings] = await Promise.all([loadOverview({ days: "7" }), loadDiagnosis(), loadPlanner(), reportSettings()]);
  if (overview.needsSetup || diagnosis.needsSetup || planner.needsSetup || !settings) throw new Error("Finish setup first");
  const plan = planner.plan;
  return buildReport({
    workspace: settings.workspaceName || "Ads",
    currency: overview.settings.currency,
    appUrl: process.env.NEXT_PUBLIC_APP_URL || process.env.BETTER_AUTH_URL || "",
    range: overview.range,
    goal: overview.goal,
    noun: overview.noun,
    totals: { ...overview.settled, spend: overview.spend },
    change: overview.change,
    store: overview.store,
    findings: diagnosis.findings,
    watching: diagnosis.watching.length,
    planUnit: planner.target === "customers" ? "margin" : "revenue",
    plan: plan.ok
      ? { ok: true, confident: plan.confident, gain: plan.gain, moves: plan.units.filter(u => Math.abs(u.recommended - u.current) >= 0.01 * u.current).map(u => ({ name: u.name, from: u.current, to: u.recommended })) }
      : plan,
  });
}

async function sendEmail(to: string[], report: { subject: string; text: string; html: string }) {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.REPORT_FROM_EMAIL;
  if (!key || !from) throw new Error("Email is not configured: set RESEND_API_KEY and REPORT_FROM_EMAIL");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to, subject: report.subject, text: report.text, html: report.html }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Email service error (${response.status})`);
}

async function sendSlack(payload: unknown) {
  const { rows } = await pool.query("SELECT report_slack_ciphertext AS c FROM instance_settings WHERE id");
  if (!rows[0]?.c) return;
  const url = decryptSecret<string>(rows[0].c);
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`Slack returned ${response.status}`);
}

/** Sends to every configured channel. With `force`, sends now; otherwise only on Monday, once a week. */
export async function sendWeeklyReport({ force = false, now = new Date() } = {}) {
  const settings = await reportSettings();
  if (!settings) return { sent: false, reason: "Finish setup first" };
  const week = isoWeek(todayIn(settings.timeZone, now));
  if (!force) {
    const last = await pool.query<{ week: string }>("SELECT week FROM report_runs ORDER BY sent_at DESC LIMIT 1");
    if (!shouldSend({ now, timeZone: settings.timeZone, lastSentWeek: last.rows[0]?.week ?? null })) return { sent: false, reason: "Not due" };
  }
  if (!settings.emails.length && !settings.slack) return { sent: false, reason: "No recipients: add an email address or a Slack webhook" };
  const report = await composeReport();
  const channels: string[] = [];
  const errors: string[] = [];
  if (settings.emails.length) await sendEmail(settings.emails, report).then(() => channels.push("email"), e => errors.push(redact(e.message)));
  if (settings.slack) await sendSlack(report.slack).then(() => channels.push("slack"), e => errors.push(redact(e.message)));
  if (!force) {
    await pool.query(
      `INSERT INTO report_runs (week, channels, error) VALUES ($1, $2, $3) ON CONFLICT (week) DO UPDATE SET channels = EXCLUDED.channels, error = EXCLUDED.error, sent_at = now()`,
      [week, channels, errors.join("; ") || null],
    );
  }
  return { sent: channels.length > 0, channels, errors, subject: report.subject };
}
