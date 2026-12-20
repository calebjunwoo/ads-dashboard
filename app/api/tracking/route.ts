import { NextResponse } from "next/server";
import { denied, requireMember } from "@/lib/access";
import { trackingSummary } from "@/lib/tracking";

export const runtime = "nodejs";

export async function GET() {
  const member = await requireMember("viewer");
  if (denied(member)) return member;
  return NextResponse.json(await trackingSummary());
}
