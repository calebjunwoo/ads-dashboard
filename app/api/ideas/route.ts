import { NextRequest, NextResponse } from "next/server";
import { denied, requireMember } from "@/lib/access";
import { pool } from "@/lib/db";
import { validIdeaId } from "@/lib/idea-id-core.mjs";
import { saveIdea } from "@/lib/ideas-store.mjs";

export const runtime = "nodejs";

/** Names an idea. The table works without a name; the ID in the ad and its link is what counts. */
export async function POST(request: NextRequest) {
  const member = await requireMember("editor");
  if (denied(member)) return member;
  try {
    const body = await request.json();
    const id = validIdeaId(body.id), name = String(body.name ?? "").trim().slice(0, 120);
    if (!name) throw new Error("Describe the idea in a few words");
    await saveIdea(pool, { id, name }, member.user.id);
    return NextResponse.json({ id, name });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not save the idea" }, { status: 400 });
  }
}
