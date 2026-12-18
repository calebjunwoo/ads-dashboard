import { createHash, randomBytes } from "node:crypto";

const hash = token => createHash("sha256").update(token).digest("hex");

/** The user's role, or null. The very first user to ask becomes the owner. */
export async function memberRole(pool, userId) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("LOCK TABLE workspace_members IN SHARE ROW EXCLUSIVE MODE");
    const mine = await client.query("SELECT role FROM workspace_members WHERE user_id = $1", [userId]);
    if (mine.rows[0]) { await client.query("COMMIT"); return mine.rows[0].role; }
    const any = await client.query("SELECT 1 FROM workspace_members LIMIT 1");
    if (any.rowCount) { await client.query("COMMIT"); return null; }
    await client.query("INSERT INTO workspace_members (user_id, role) VALUES ($1, 'owner')", [userId]);
    await client.query("COMMIT");
    return "owner";
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/** Returns the one-time token for the invite link. Only its hash is stored. */
export async function createInvite(pool, { email, role, createdBy, days = 7 }) {
  if (!["editor", "viewer"].includes(role)) throw new Error("Invite as editor or viewer");
  const address = String(email).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new Error("Enter a valid email address");
  const token = randomBytes(32).toString("base64url");
  await pool.query(
    "INSERT INTO workspace_invites (token_hash, email, role, created_by, expires_at) VALUES ($1, $2, $3, $4, now() + make_interval(days => $5))",
    [hash(token), address, role, createdBy, days],
  );
  return token;
}

/** Accepts an invite for the signed-in user, whose email must match the invite. */
export async function acceptInvite(pool, token, user) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query("SELECT * FROM workspace_invites WHERE token_hash = $1 FOR UPDATE", [hash(String(token))]);
    const invite = rows[0];
    if (!invite) throw new Error("This invite link is not valid");
    if (invite.accepted_at) throw new Error("This invite has already been used");
    if (new Date(invite.expires_at) < new Date()) throw new Error("This invite has expired; ask for a new one");
    if (invite.email !== String(user.email || "").trim().toLowerCase()) throw new Error("This invite was sent to a different email address; sign in with that one");
    await client.query(
      `INSERT INTO workspace_members (user_id, role, added_by) VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE SET role = EXCLUDED.role`,
      [user.id, invite.role, invite.created_by],
    );
    await client.query("UPDATE workspace_invites SET accepted_by = $1, accepted_at = now() WHERE id = $2", [user.id, invite.id]);
    await client.query("COMMIT");
    return invite.role;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function setRole(pool, userId, role) {
  if (!["owner", "editor", "viewer", "removed"].includes(role)) throw new Error("Unknown role");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("LOCK TABLE workspace_members IN SHARE ROW EXCLUSIVE MODE");
    const owners = await client.query("SELECT user_id FROM workspace_members WHERE role = 'owner'");
    if (role !== "owner" && owners.rows.length === 1 && owners.rows[0].user_id === userId) throw new Error("A workspace needs at least one owner; make someone else owner first (the last owner cannot step down)");
    if (role === "removed") await client.query("DELETE FROM workspace_members WHERE user_id = $1", [userId]);
    else await client.query("UPDATE workspace_members SET role = $2 WHERE user_id = $1", [userId, role]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function listMembers(pool) {
  const { rows } = await pool.query(
    `SELECT m.user_id, m.role, m.added_at, u.name, u.email FROM workspace_members m LEFT JOIN "user" u ON u.id = m.user_id ORDER BY m.added_at`,
  );
  const invites = await pool.query("SELECT id, email, role, expires_at FROM workspace_invites WHERE accepted_at IS NULL AND expires_at > now() ORDER BY created_at DESC");
  return { members: rows, invites: invites.rows };
}
