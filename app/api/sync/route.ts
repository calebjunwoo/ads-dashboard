import { NextRequest, NextResponse } from "next/server";
import { denied, requireMember } from "@/lib/access";
import { isCronRequest, syncAll } from "@/lib/sync";

export const runtime = "nodejs";
export const maxDuration = 300;

async function handle(request: NextRequest) {
  if (!isCronRequest(request.headers.get("authorization"))) {
    const member = await requireMember("editor");
    if (denied(member)) return member;
  }
  try {
    return NextResponse.json(await syncAll());
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Sync failed" }, { status: 400 });
  }
}

export const GET = handle;
export const POST = handle;
