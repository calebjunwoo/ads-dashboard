import { NextResponse } from "next/server";
import { toCsv } from "@/lib/changes-core.mjs";
import { listChanges } from "@/lib/changes-store.mjs";
import { currentUser } from "@/lib/connections";
import { pool } from "@/lib/db";

export const runtime = "nodejs";

export async function GET() {
  if (!(await currentUser())) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  return new NextResponse(toCsv(await listChanges(pool, 1000)), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="proposed-budget-changes.csv"' },
  });
}
