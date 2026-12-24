import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import pg from "pg";
import { chunkRange, normalizeGoogleAds, normalizeGoogleAssetGroups, normalizeMetaAds } from "../lib/ad-detail-core.mjs";
import { setupDatabase } from "../lib/db-setup.mjs";
import { ideaIn, resolveIdea, validIdeaId } from "../lib/idea-id-core.mjs";
import { customersFrom, ideaPayback, paybackGoal, reconcile, spendByIdea } from "../lib/ideas-core.mjs";
import { adsBetween, controlTotals, paymentsUntil, pullPayments, saveAdDetail, saveControlTotal, savePayments } from "../lib/ideas-store.mjs";
import { hashWith, parsePayments } from "../lib/payments-core.mjs";
import { addUser } from "./db-helpers.mjs";

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const day = (d, i) => new Date(Date.parse(`${d}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);

describe("the idea ID", () => {
  it("is read by the rule shared with the tracking server", () => {
    for (const [text, id] of JSON.parse(readFileSync(new URL("fixtures/idea-ids.json", import.meta.url)))) assert.equal(ideaIn(text), id, text);
    assert.equal(validIdeaId(" pl014 "), "PL014");
    assert.throws(() => validIdeaId("PL14"));
  });
  it("needs name and link to agree, and never guesses between two", () => {
    const at = (names, links) => { const r = resolveIdea({ names, links }); return [r.status, r.ideaId]; };
    assert.deepEqual(at(["PL014_v2", "Set", "PL099 campaign"], ["https://x.example/?utm_campaign=pl014"]), ["linked", "PL014"]);
    assert.deepEqual(at(["PL014_v2"], ["utm_source=fb&utm_campaign=PL015"]), ["conflict", null]);
    assert.deepEqual(at(["PL014_or_PL015"], ["utm_campaign=PL014"]), ["conflict", null]);
    assert.deepEqual(at(["PL014"], ["https://x.example/"]), ["name_only", "PL014"]);
    assert.deepEqual(at(["Video 3"], ["idea_id=PL014&utm_campaign=PL099"]), ["link_only", "PL014"]);
    assert.deepEqual(at(["PL014"], null), ["unchecked", "PL014"]);
    assert.deepEqual(at(["Video 3"], ["https://x.example/PL014"]), ["none", null]); // only parameters reach the CRM
  });
});

describe("single ads from the platforms", () => {
  it("reads a Google search ad, which has no name, through its ad group and custom parameters", () => {
    const [r] = normalizeGoogleAds([{ segments: { date: "2026-12-01" }, metrics: { costMicros: "12340000" }, customer: {}, campaign: { id: "1", name: "Search", trackingUrlTemplate: "{lpurl}?utm_campaign={_idea}", urlCustomParameters: [{ key: "idea", value: "PL099" }] }, adGroup: { id: "2", name: "PL014 dinner", urlCustomParameters: [{ key: "idea", value: "PL014" }] }, adGroupAd: { ad: { id: "3", finalUrls: ["https://x.example/a"] } } }]);
    assert.deepEqual([r.adId, r.name, r.spend, r.status, r.ideaId], ["3", "PL014 dinner", 12.34, "linked", "PL014"]);
  });
  it("uses the most specific final URL suffix, and asset groups for Performance Max", () => {
    const base = { segments: { date: "2026-12-01" }, metrics: { costMicros: "1000000" }, customer: { finalUrlSuffix: "utm_campaign=PL001" }, campaign: { id: "1", name: "PMax", finalUrlSuffix: "utm_campaign=PL002" } };
    const [r] = normalizeGoogleAssetGroups([{ ...base, assetGroup: { id: "9", name: "PL014 group", finalUrlSuffix: "utm_campaign=PL014" } }]);
    assert.deepEqual([r.adId, r.kind, r.status], ["ag9", "asset_group", "linked"]);
    assert.equal(normalizeGoogleAssetGroups([{ ...base, assetGroup: { id: "9", name: "Group" } }])[0].ideaId, "PL002");
  });
  it("reads Meta url_tags and fills the name macros", () => {
    const row = { ad_id: "7", ad_name: "PL014_video & more", adset_name: "Broad", campaign_id: "1", campaign_name: "C", date_start: "2026-12-01", spend: "5.10" };
    const status = c => normalizeMetaAds([row], new Map(c ? [["7", c]] : []))[0].status;
    assert.equal(status({ url_tags: "utm_source=fb&utm_campaign={{ad.name}}" }), "linked");
    assert.equal(status({ url_tags: "utm_campaign={{campaign.name}}" }), "name_only");
    assert.equal(status({ object_story_spec: { video_data: { call_to_action: { value: { link: "https://x.example/?idea_id=PL015" } } } } }), "conflict");
    assert.equal(status(null), "unchecked");
  });
  it("splits a long range without gaps or overlaps", () => {
    assert.deepEqual(chunkRange({ startDate: "2026-01-01", endDate: "2026-03-05" }), [{ startDate: "2026-01-01", endDate: "2026-01-30" }, { startDate: "2026-01-31", endDate: "2026-03-01" }, { startDate: "2026-03-02", endDate: "2026-03-05" }]);
  });
});

const campaign = (date, spend, extra = {}) => ({ date, provider: "meta", accountId: "a", campaignId: "1", campaignName: "Prospecting", spend, currency: "AUD", ...extra });
const ad = (date, ideaId, spend, extra = {}) => ({ date, provider: "meta", accountId: "a", campaignId: "1", ideaId, status: "linked", spend, ...extra });
const pay = (customer, date, amount, ideaId = null, extra = {}) => ({ source: "tracking", customer, date, amount, ideaId, isNew: null, currency: "AUD", ...extra });
const STORE = { model: "store", grossMargin: 0.5 };

describe("spend by idea", () => {
  it("always adds up to the campaign total; what no ad explains goes by the campaign's name or to unknown", () => {
    const d = "2026-10-01";
    const rows = spendByIdea([campaign(d, 100), campaign(d, 50, { campaignId: "2", campaignName: "PL020 test" }), campaign(d, 10, { campaignId: "3" })],
      [ad(d, "PL014", 60), ad(d, null, 15), ad("2026-09-01", "PL014", 999)], ideaIn);
    const of = id => rows.filter(r => r.ideaId === id).reduce((s, r) => s + r.spend, 0);
    assert.deepEqual([of("PL014"), of("PL020"), of(null)], [60, 50, 50]);
    assert.equal(rows.reduce((s, r) => s + r.spend, 0), 160);
  });
});

describe("60-day payback", () => {
  it("counts days 0 to 59 after the first payment, refunds included, and keeps the first idea", () => {
    const [c] = customersFrom([pay("x", "2026-01-10", 100, "PL014"), pay("x", day("2026-01-10", 59), 40, "PL015"), pay("x", day("2026-01-10", 60), 1000, "PL015"), pay("x", "2026-01-20", -30, "PL014")]);
    assert.deepEqual([c.ideaId, c.revenue], ["PL014", 110]);
  });
  it("works out by hand", () => {
    // 100 spent; two customers, 160 and 80 within 60 days, at a 50% margin: 120 back, 1.2 times.
    const end = "2026-06-30", old = "2026-04-01";
    const t = ideaPayback({ spend: [{ date: old, ideaId: "PL014", traced: true, spend: 100 }, { date: end, ideaId: "PL014", traced: true, spend: 300 }], endDate: end, inputs: STORE, names: { PL014: "Dinner" },
      payments: [pay("a", old, 100, "PL014"), pay("a", "2026-05-01", 60, "PL014"), pay("b", old, 80, "PL014"), pay("c", end, 20, "PL014"), pay("d", old, 500, null)] });
    const r = t.ideas[0];
    assert.equal(t.matureEnd, "2026-05-02");
    assert.deepEqual([r.name, r.spend, r.customers, r.margin, r.payback, r.costPerCustomer], ["Dinner", 100, 2, 120, 1.2, 50]);
    near(r.paybackSoFar, 130 / 400);
    near(r.high / r.payback, Math.exp((1.96 * Math.hypot(80, 40)) / 120));
    assert.equal(r.verdict, "unclear");
    assert.deepEqual([t.unknown.customers, t.unknown.payback], [1, null]);
    assert.deepEqual([t.totals.totalSpend, t.totals.customers, t.totals.margin], [400, 3, 370]);
  });
  it("leaves out spend from before payments were recorded, and customers known to be returning", () => {
    const t = ideaPayback({ spend: [{ date: "2026-01-01", ideaId: "PL014", traced: true, spend: 900 }, { date: "2026-02-01", ideaId: "PL014", traced: true, spend: 100 }], endDate: "2026-06-30", inputs: STORE, payments: [pay("a", "2026-02-01", 100, "PL014"), pay("b", "2026-02-02", 100, "PL014", { isNew: false })] });
    assert.deepEqual([t.start, t.ideas[0].spend, t.ideas[0].customers, t.returning], ["2026-02-01", 100, 1, 1]);
  });
  it("calls a young idea early, and one with no customers only when bad luck cannot explain it", () => {
    const run = spend => ideaPayback({ spend: [{ date: "2026-02-01", ideaId: "PL014", traced: true, spend }, { date: "2026-06-20", ideaId: "PL015", traced: true, spend: 50 }], endDate: "2026-06-30", inputs: STORE, payments: [pay("z", "2026-02-01", 100)] });
    assert.deepEqual(run(100).ideas.map(r => [r.ideaId, r.verdict]), [["PL014", "unclear"], ["PL015", "early"]]);
    assert.equal(run(1000).ideas[0].verdict, "above"); // three customers worth 50 each would still be far short
  });
  it("does not call an idea behind when its links lost the ID, unless it would be behind anyway", () => {
    const run = (lost, kept) => ideaPayback({ endDate: "2026-06-30", inputs: STORE, spend: [{ date: "2026-02-01", ideaId: "PL014", spend: lost, traced: false }, { date: "2026-02-01", ideaId: "PL014", spend: kept, traced: true }],
      payments: Array.from({ length: 50 }, (_, i) => pay(`c${i}`, "2026-02-01", 20, "PL014")) }).ideas[0]; // 500 of margin
    assert.deepEqual([run(1000, 400).verdict, run(1000, 400).untraced], ["untraced", 1000 / 1400]);
    assert.equal(run(1000, 2000).verdict, "above");
    assert.equal(run(100, 100).verdict, "within");
  });
  it("sets the bar for a subscription at the pace of its payback target", () => {
    const sub = { model: "subscription", grossMargin: 0.8, monthlyRevenue: 10, monthlyChurn: 0, paybackMonths: 12, horizonMonths: 24, qualifyDays: 7, customerDays: 14 };
    near(paybackGoal(sub), 2 / 12);
    assert.equal(paybackGoal({ ...sub, paybackMonths: 1 }), 1);
    assert.equal(paybackGoal(STORE), 1);
  });
});

describe("checks against outside totals", () => {
  const days = Array.from({ length: 92 }, (_, i) => day("2026-10-01", i)).filter(d => d <= "2026-12-20");
  const campaignRows = days.map(d => campaign(d, 10));
  it("shows the gap in money and percent, only for whole months the data covers", () => {
    const { ads, payments } = reconcile({ campaignRows, adRows: days.map(d => ad(d, "PL014", 9)), endDate: "2026-12-20",
      payments: days.slice(5).map(d => pay("a", d, 20)), storeRows: days.map(d => ({ date: d, revenue: 25, currency: "AUD" })),
      typed: [{ month: "2026-11-01", kind: "meta", accountId: "a", amount: 301 }, { month: "2026-10-01", kind: "meta", accountId: "a", amount: 400 }, { month: "2026-11-01", kind: "payments", accountId: "AUD", amount: 600 }] });
    assert.deepEqual(ads.map(c => [c.month, c.ours, c.byAd, c.theirs, c.difference, c.matches]), [["2026-11", 300, 270, 301, -1, true], ["2026-10", 310, 279, 400, -90, false]]);
    assert.deepEqual(payments.map(c => [c.month, c.ours, c.store.theirs, c.store.share, c.matches]), [["2026-11", 600, 750, -0.2, true]]); // October starts late
  });
  it("counts the last month as ended on its last day, and compares nothing with nothing", () => {
    const { ads } = reconcile({ campaignRows, adRows: [], payments: [], endDate: "2026-11-30" });
    assert.deepEqual(ads.map(c => [c.month, c.theirs, c.matches]), [["2026-11", null, null], ["2026-10", null, null]]);
  });
});

describe("payments from a CSV", () => {
  const hash = hashWith("k".repeat(64));
  it("reads a Stripe export, takes refunds off, and keeps no email", () => {
    const { rows, skipped, ignored } = parsePayments("id,Created date (UTC),Amount,Amount Refunded,Currency,Customer Email,Status,Card Name,idea_id (metadata)\nch_1,2026-12-01 10:00:00,\"1,200.50\",200.5,aud,Jane@Example.com,Paid,Jane,PL014\nch_2,2026-12-02 10:00:00,50,0,aud, jane@example.com ,Paid,Jane,\nch_3,2026-12-02 10:00:00,50,0,aud,x@y.z,Failed,X,PL014", { hash, currency: "USD" });
    assert.deepEqual(rows.map(r => [r.paymentId, r.date, r.amount, r.currency, r.ideaId]), [["ch_1", "2026-12-01", 1000, "AUD", "PL014"], ["ch_2", "2026-12-02", 50, "AUD", null]]);
    assert.equal(rows[0].customer, rows[1].customer);
    assert.doesNotMatch(JSON.stringify(rows), /jane/i);
    assert.deepEqual([skipped, ignored], [[{ line: 4, reason: 'Status "Failed" is not a payment' }], ["Card Name"]]);
  });
  it("gives lines without an ID a stable one, and keeps two equal payments apart", () => {
    const text = "date,customer,amount,idea_id\n2026-12-01,a,10,PL014\n2026-12-01,a,10,PL014";
    const ids = () => parsePayments(text, { hash, currency: "USD" }).rows.map(r => r.paymentId);
    assert.equal(new Set(ids()).size, 2);
    assert.deepEqual(ids(), ids());
    assert.throws(() => parsePayments("date,customer,amount\n", { hash, currency: "USD" }), /idea_id/);
  });
});

const url = process.env.TEST_DATABASE_URL;
describe("ideas in the database", { skip: !url && "TEST_DATABASE_URL not set" }, () => {
  let pool;
  const account = { userId: "u1", provider: "meta", accountId: "idea-acc" };
  before(async () => {
    pool = new pg.Pool({ connectionString: url, max: 2 });
    await setupDatabase(pool); await addUser(pool, "u1");
    await pool.query("INSERT INTO ad_accounts (user_id, provider, account_id, name) VALUES ('u1', 'meta', 'idea-acc', 'A') ON CONFLICT DO NOTHING");
  });
  after(async () => { await pool?.end(); });
  const row = (date, adId, spend, ideaId) => ({ date, kind: "ad", adId, campaignId: "1", campaignName: "C", name: adId, spend, ideaId, nameId: ideaId, linkId: ideaId, status: ideaId ? "linked" : "none" });

  it("replaces the days pulled, moves an ad's history when it is given an ID, and leaves other days alone", async () => {
    await saveAdDetail(pool, account, { startDate: "2026-11-01", endDate: "2026-11-02" }, [row("2026-11-01", "x", 5, null), row("2026-11-02", "x", 6, null), row("2026-11-02", "gone", 9, null)]);
    await saveAdDetail(pool, account, { startDate: "2026-11-02", endDate: "2026-11-02" }, [row("2026-11-02", "x", 7, "PL014")]);
    const rows = (await adsBetween(pool, "2026-11-01", "2026-11-30")).sort((a, b) => a.date.localeCompare(b.date));
    assert.deepEqual(rows.map(r => [r.date, r.adId, r.spend, r.ideaId]), [["2026-11-01", "x", 5, "PL014"], ["2026-11-02", "x", 7, "PL014"]]);
  });

  it("pulls the ledger in pages, then only what is new, and starts over on a new disk", async () => {
    let ledger = Array.from({ length: 5 }, (_, i) => ({ seq: i + 1, payment_id: `o${i + 1}`, customer: "c", paid_at: Date.parse("2026-11-05T00:00:00Z"), amount: 10, currency: "AUD", idea_id: "PL014" }));
    const asked = [];
    const page = async after => { asked.push(after); return { limit: 2, last: ledger.at(-1).seq, payments: ledger.filter(p => p.seq > after).slice(0, 2) }; };
    const toDate = ms => new Date(ms).toISOString().slice(0, 10);
    assert.equal(await pullPayments(pool, page, toDate), 5);
    assert.deepEqual(asked, [0, 2, 4]);
    assert.equal(await pullPayments(pool, page, toDate), 0);
    ledger = [{ ...ledger[0], payment_id: "o6" }];
    assert.equal(await pullPayments(pool, page, toDate), 1);
    assert.equal((await paymentsUntil(pool, "2026-11-30")).filter(p => p.source === "tracking").length, 6);
  });

  it("stores an upload once however often it is sent, and a typed total until it is cleared", async () => {
    const p = { paymentId: "ch_1", customer: "h", date: "2026-11-06", amount: 5, currency: "AUD", ideaId: null, isNew: null };
    await savePayments(pool, "upload", [p]); await savePayments(pool, "upload", [{ ...p, amount: 4 }]);
    assert.deepEqual((await paymentsUntil(pool, "2026-11-30")).filter(x => x.source === "upload").map(x => x.amount), [4]);
    const total = { month: "2026-11", kind: "meta", accountId: "idea-acc", amount: 12.5 };
    await saveControlTotal(pool, total, "u1");
    assert.deepEqual(await controlTotals(pool), [{ ...total, month: "2026-11-01" }]);
    await saveControlTotal(pool, { ...total, amount: null }, "u1");
    assert.deepEqual(await controlTotals(pool), []);
  });
});
