import { denied, requireMember } from "@/lib/access";
import { NextRequest, NextResponse } from "next/server";

import { fetchReport } from "@/lib/ad-platforms";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const member = await requireMember("editor");
  if (denied(member)) return member;
  const { user } = member;
  try {
    const body = await request.json();
    if (body.provider !== "google" && body.provider !== "meta") return NextResponse.json({ error: "Choose Google Ads or Meta Ads" }, { status: 400 });
    const rows = await fetchReport(user.id, body.provider, { accountId: String(body.accountId || ""), managerId: String(body.managerId || ""), startDate: String(body.startDate || ""), endDate: String(body.endDate || "") });
    return NextResponse.json({ rows, count: rows.length });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to load advertising report" }, { status: 400 });
  }
}
