import { NextResponse } from "next/server";
import { redirect } from "next/navigation";
import { roleAllows, type Role } from "@/lib/access-core.mjs";
import { memberRole } from "@/lib/access-store.mjs";
import { currentUser } from "@/lib/connections";
import { pool } from "@/lib/db";

export type Member = { user: NonNullable<Awaited<ReturnType<typeof currentUser>>>; role: Role };

/** For API routes: the member, or the error response to return. */
export async function requireMember(needed: Role): Promise<Member | NextResponse> {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const role = await memberRole(pool, user.id);
  if (!roleAllows(role, needed)) {
    return NextResponse.json({ error: role ? `This needs the ${needed} role` : "You are not a member of this workspace; ask its owner for an invite" }, { status: 403 });
  }
  return { user, role: role as Role };
}

export const denied = (m: Member | NextResponse): m is NextResponse => m instanceof NextResponse;

/** For pages: redirects when signed out, without access, or without the role. */
export async function pageMember(needed: Role = "viewer"): Promise<Member> {
  const user = await currentUser();
  if (!user) redirect("/");
  const role = await memberRole(pool, user.id);
  if (!role) redirect("/no-access");
  if (!roleAllows(role, needed)) redirect("/overview");
  return { user, role };
}
