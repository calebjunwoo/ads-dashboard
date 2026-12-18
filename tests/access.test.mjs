import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { roleAllows } from "../lib/access-core.mjs";

describe("roles", () => {
  it("rank viewer < editor < owner", () => {
    assert.equal(roleAllows("viewer", "viewer"), true);
    assert.equal(roleAllows("viewer", "editor"), false);
    assert.equal(roleAllows("editor", "editor"), true);
    assert.equal(roleAllows("owner", "editor"), true);
    assert.equal(roleAllows(null, "viewer"), false);
  });
});

const url = process.env.TEST_DATABASE_URL;
describe("membership", { skip: !url && "TEST_DATABASE_URL not set" }, () => {
  let pool;
  before(async () => {
    pool = new pg.Pool({ connectionString: url, max: 3 });
    const { runMigrations } = await import("../lib/migrate.mjs");
    await runMigrations(pool);
    await pool.query("DELETE FROM workspace_invites; DELETE FROM workspace_members;");
    for (const id of ["owner1", "late", "invitee", "imposter"]) await pool.query(`INSERT INTO "user" (id) VALUES ($1) ON CONFLICT DO NOTHING`, [id]);
  });
  after(async () => { await pool?.end(); });

  it("makes the first person the owner and turns everyone after away", async () => {
    const { memberRole } = await import("../lib/access-store.mjs");
    assert.equal(await memberRole(pool, "owner1"), "owner");
    assert.equal(await memberRole(pool, "late"), null);
    assert.equal(await memberRole(pool, "owner1"), "owner");
  });

  it("only lets the invited email use an invite, once, before it expires", async () => {
    const { acceptInvite, createInvite, memberRole } = await import("../lib/access-store.mjs");
    const token = await createInvite(pool, { email: "Pat@Client.com", role: "editor", createdBy: "owner1" });
    await assert.rejects(acceptInvite(pool, token, { id: "imposter", email: "someone@else.com" }), /different email/);
    assert.equal(await acceptInvite(pool, token, { id: "invitee", email: "pat@client.com" }), "editor");
    assert.equal(await memberRole(pool, "invitee"), "editor");
    await assert.rejects(acceptInvite(pool, token, { id: "invitee", email: "pat@client.com" }), /already been used/);
    const expired = await createInvite(pool, { email: "x@y.z", role: "viewer", createdBy: "owner1", days: -1 });
    await assert.rejects(acceptInvite(pool, expired, { id: "late", email: "x@y.z" }), /expired/);
    await assert.rejects(acceptInvite(pool, "not-a-token", { id: "late", email: "x@y.z" }), /not valid/);
  });

  it("keeps at least one owner", async () => {
    const { setRole } = await import("../lib/access-store.mjs");
    await assert.rejects(setRole(pool, "owner1", "viewer"), /last owner/);
    await setRole(pool, "invitee", "viewer");
  });
});
