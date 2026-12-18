import { NextRequest, NextResponse } from "next/server";
import { denied, requireMember } from "@/lib/access";
import { composeReport, sendWeeklyReport } from "@/lib/report";
import { isCronRequest } from "@/lib/sync";

export const runtime = "nodejs";
export const maxDuration = 120;

/** Daily cron: sends on Monday in the workspace's time zone, once per week. */
export async function GET(request: NextRequest) {
  if (!isCronRequest(request.headers.get("authorization"))) {
    const member = await requireMember("viewer");
    if (denied(member)) return member;
    try { return NextResponse.json({ preview: await composeReport() }); } // signed-in preview
    catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not build the report" }, { status: 400 }); }
  }
  return NextResponse.json(await sendWeeklyReport());
}

/** "Send a test report now" from Connections. */
export async function POST() {
  const member = await requireMember("editor");
  if (denied(member)) return member;
  try { return NextResponse.json(await sendWeeklyReport({ force: true })); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not send" }, { status: 400 }); }
}
