import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { canMove, toCsv } from "../lib/changes-core.mjs";

describe("change status", () => {
  it("only moves forward: proposed → approved or rejected, approved → applied or rejected", () => {
    assert.equal(canMove("proposed", "approved"), true);
    assert.equal(canMove("proposed", "applied"), false);
    assert.equal(canMove("approved", "applied"), true);
    assert.equal(canMove("applied", "proposed"), false);
    assert.equal(canMove("rejected", "approved"), false);
  });
  it("exports CSV with quoting, ready for a bulk edit sheet", () => {
    const csv = toCsv([{ id: 1, created_at: "2026-12-18T01:00:00Z", provider: "meta", account_id: "1", campaign_id: "9", campaign_name: 'Retargeting, "30-day"', daily_from: 86, daily_to: 112, currency: "AUD", status: "approved", note: null }]);
    assert.equal(csv.split("\n")[0], "id,created_at,platform,account_id,campaign_id,campaign_name,daily_budget_from,daily_budget_to,change_pct,currency,status,note");
    assert.match(csv, /"Retargeting, ""30-day"""/);
    assert.match(csv, /,30\.2,AUD,approved,$/m);
  });
});

const url = process.env.TEST_DATABASE_URL;
describe("change store", { skip: !url && "TEST_DATABASE_URL not set" }, () => {
  let pool;
  before(async () => {
    pool = new pg.Pool({ connectionString: url, max: 2 });
    const { setupDatabase } = await import("../lib/db-setup.mjs");
    const { addUser } = await import("./db-helpers.mjs");
    await setupDatabase(pool);
    for (const id of ["u1", "u2"]) await addUser(pool, id);
  });
  after(async () => { await pool?.end(); });

  it("records a batch, enforces the order of decisions, and remembers who decided", async () => {
    const { createBatch, listChanges, setStatus } = await import("../lib/changes-store.mjs");
    await createBatch(pool, "u1", [{ provider: "meta", accountId: "1", campaignId: "9", campaignName: "R", from: 86, to: 112 }], { currency: "AUD", gain: { low: 10, mid: 50, high: 90 } });
    const [row] = await listChanges(pool);
    assert.equal(row.status, "proposed");
    await assert.rejects(setStatus(pool, row.id, "applied", "u2"), /Cannot move/);
    const approved = await setStatus(pool, row.id, "approved", "u2");
    assert.equal(approved.status, "approved");
    assert.equal(approved.decided_by, "u2");
    assert.equal((await setStatus(pool, row.id, "applied", "u2")).status, "applied");
  });
});
