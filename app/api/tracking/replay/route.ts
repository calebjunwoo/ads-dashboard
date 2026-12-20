import { NextResponse } from "next/server";
import { denied, requireMember } from "@/lib/access";
import { replayTracking } from "@/lib/tracking";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST() {
  const member = await requireMember("editor");
  if (denied(member)) return member;
  try {
    return NextResponse.json(await replayTracking());
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Replay failed" }, { status: 502 });
  }
}
