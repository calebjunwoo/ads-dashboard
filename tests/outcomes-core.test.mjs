import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseOutcomes } from "../lib/outcomes-core.mjs";

describe("parseOutcomes", () => {
  it("reads daily totals per campaign", () => {
    const { rows, skipped } = parseOutcomes("date,campaign,leads,qualified,customers\n2026-12-01,Brand Search,10,4,1\n2026-12-01,Brand Search,2,0,0\n");
    assert.deepEqual(rows, [{ date: "2026-12-01", campaign: "Brand Search", conversions: 12, qualified: 4, customers: 1 }]);
    assert.equal(skipped.length, 0);
  });
  it("reads a CRM export with one line per lead, and keeps nothing about the person", () => {
    const csv = 'Email,Create Date,utm_campaign,Lifecycle Stage,Qualified,Closed Won\r\na@x.com,2026-12-01 09:30,"Demo, form",SQL,yes,\r\nb@x.com,2026-12-01T10:00:00Z,"Demo, form",Lead,no,false\r\nc@x.com,2026-12-02,"Demo, form",Customer,2026-12-05,2026-12-20\r\n';
    const out = parseOutcomes(csv);
    assert.deepEqual(out.rows, [
      { date: "2026-12-01", campaign: "Demo, form", conversions: 2, qualified: 1, customers: 0 },
      { date: "2026-12-02", campaign: "Demo, form", conversions: 1, qualified: 1, customers: 1 },
    ]);
    assert.deepEqual(out.ignored, ["Email", "Lifecycle Stage"]);
    assert.ok(!JSON.stringify(out.rows).includes("@"));
  });
  it("recognises CRM date columns: a date there means it happened", () => {
    const { rows } = parseOutcomes("Create Date,utm_campaign,Became a Sales Qualified Lead Date,Became a Customer Date\n2026-12-01,A,2026-12-03,\n2026-12-01,A,,");
    assert.deepEqual(rows, [{ date: "2026-12-01", campaign: "A", conversions: 2, qualified: 1, customers: 0 }]);
  });
  it("skips lines it cannot use and says which", () => {
    const out = parseOutcomes("date;campaign;trials;customers\n12/01/2026;A;3;1\n2026-12-01;;3;1\n2026-12-01;A;3;5\n2026-12-01;A;3;1");
    assert.deepEqual(out.rows, [{ date: "2026-12-01", campaign: "A", conversions: 3, qualified: 0, customers: 1 }]);
    assert.deepEqual(out.skipped.map(s => s.line), [2, 3, 4]);
    assert.match(out.skipped[0].reason, /YYYY-MM-DD/);
    assert.match(out.skipped[2].reason, /more customers/);
  });
  it("refuses a file without the columns it needs", () => {
    assert.throws(() => parseOutcomes("name,amount\nx,1"), /date.*campaign/i);
    assert.throws(() => parseOutcomes("date,campaign\n2026-12-01,A"), /customers/i);
    assert.throws(() => parseOutcomes(""), /empty/i);
  });
});
