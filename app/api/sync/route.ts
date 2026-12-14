import { NextRequest, NextResponse } from "next/server";
import { currentUser } from "@/lib/connections";
import { isCronRequest, syncAll } from "@/lib/sync";

export const runtime = "nodejs";
export const maxDuration = 300;

async function handle(request: NextRequest) {
  if (!isCronRequest(request.headers.get("authorization")) && !(await currentUser())) {
    return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  }
  try {
    const runs = await syncAll();
    return NextResponse.json({ runs });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Sync failed" }, { status: 400 });
  }
}

export const GET = handle;
export const POST = handle;
