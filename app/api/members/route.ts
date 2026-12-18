import { NextRequest, NextResponse } from "next/server";
import { denied, requireMember } from "@/lib/access";
import { createInvite, listMembers, setRole } from "@/lib/access-store.mjs";
import { pool } from "@/lib/db";

export const runtime = "nodejs";

export async function GET() {
  const member = await requireMember("owner");
  if (denied(member)) return member;
  return NextResponse.json(await listMembers(pool));
}

/** Create an invite. The link is shown once to the owner, who sends it; only its hash is stored. */
export async function POST(request: NextRequest) {
  const member = await requireMember("owner");
  if (denied(member)) return member;
  try {
    const body = await request.json();
    const token = await createInvite(pool, { email: String(body.email || ""), role: body.role, createdBy: member.user.id });
    const origin = process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin;
    return NextResponse.json({ link: `${origin}/invite?token=${token}`, expiresInDays: 7 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not create the invite" }, { status: 400 });
  }
}

export async function PATCH(request: NextRequest) {
  const member = await requireMember("owner");
  if (denied(member)) return member;
  try {
    const { userId, role } = await request.json();
    await setRole(pool, String(userId || ""), role);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not change the role" }, { status: 400 });
  }
}
