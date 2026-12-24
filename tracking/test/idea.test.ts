import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { ideaIn, ideaInUrl } from "../src/idea.js";
import type { LedgerRow } from "../src/payments.js";
import { TAG_JS } from "../src/tag.js";
import { AUTH, NOW, SECRET, setup } from "./helpers.js";

const cases = JSON.parse(
  readFileSync(new URL("../../tests/fixtures/idea-ids.json", import.meta.url), "utf8"),
) as [string, string | null][];

function visit(search: string, cookies = "") {
  const jar = new Map(
    cookies
      .split("; ")
      .filter(Boolean)
      .map((c) => c.split("=") as [string, string]),
  );
  const field = { value: "" };
  const win: Record<string, any> = {
    location: { search, href: `https://shop.example/${search}` },
    document: {
      get cookie() {
        return [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
      },
      set cookie(line: string) {
        const [k, v] = line.split(";")[0]!.split("=") as [string, string];
        jar.set(k, v);
      },
      currentScript: { src: "https://track.shop.example/tag.js" },
      querySelectorAll: () => [field],
    },
    fetch: async () => ({ ok: true }),
    URLSearchParams,
    Date,
    Math,
  };
  win.window = win;
  runInNewContext(TAG_JS, win);
  return { sst: win.sst, field, cookie: () => win.document.cookie as string };
}
const yes = { ad_storage: "granted", ad_user_data: "granted" };

describe("the idea ID", () => {
  it("is read the same way here, in the browser tag and in the dashboard", () => {
    for (const [text, id] of cases) {
      expect(ideaIn(text) ?? null, text).toBe(id);
      const link = `?utm_campaign=${encodeURIComponent(text)}`;
      expect(ideaInUrl(`/p${link}`) ?? null, text).toBe(id);
      expect(visit(link).sst.idea() ?? null, text).toBe(id);
    }
  });

  it("keeps the first idea when the visitor comes back through another, and fills the form", () => {
    const first = visit("?idea_id=PL014&utm_campaign=PL099");
    expect(first.sst.idea(yes)).toBe("PL014");
    const later = visit("?utm_campaign=PL015", first.cookie());
    expect(later.sst.idea(yes)).toBe("PL014");
    expect(later.field.value).toBe("PL014");
  });

  it("stores nothing without consent, but still knows the link the visitor is on", () => {
    const v = visit("?utm_campaign=PL014");
    expect(v.sst.idea({ ad_storage: "denied" })).toBe("PL014");
    expect(v.cookie()).toBe("");
  });
});

describe("the payment ledger", () => {
  const admin = { authorization: "Bearer admin-token" };
  const shop = (app: ReturnType<typeof setup>["app"], topic: string, payload: unknown) => {
    const body = JSON.stringify(payload);
    const sig = createHmac("sha256", SECRET).update(body).digest("base64");
    return app.request("/shop/shopify", {
      method: "POST",
      headers: { "x-shopify-topic": topic, "x-shopify-hmac-sha256": sig },
      body,
    });
  };
  const order = (id: number, extra: object = {}) => ({
    id,
    currency: "AUD",
    total_price: "100.00",
    processed_at: "2026-12-14T00:00:00Z",
    customer: { id: 77, email: "jane@example.com" },
    ...extra,
  });
  const ledger = async (app: ReturnType<typeof setup>["app"], query = "") =>
    ((await (await app.request(`/payments${query}`, { headers: admin })).json()) as any)
      .payments as LedgerRow[];

  it("follows an order from the landing page to a refund, and counts a resent webhook once", async () => {
    const { app, bodies } = setup();
    const paid = order(1, { landing_site: "/plumbers/dinner?utm_campaign=PL014" });
    await shop(app, "orders/paid", paid);
    await shop(app, "orders/paid", paid);
    const refund = {
      id: 9,
      order_id: 1,
      created_at: "2026-12-20T00:00:00Z",
      transactions: [
        { kind: "refund", status: "success", amount: "30.00", currency: "AUD" },
        { kind: "refund", status: "failure", amount: "99.00", currency: "AUD" },
      ],
    };
    await shop(app, "refunds/create", refund);
    await shop(app, "refunds/create", refund);
    const rows = await ledger(app);
    expect(rows.map((r) => [r.payment_id, r.amount, r.idea_id])).toEqual([
      ["1", 100, "PL014"],
      ["refund:9", -30, "PL014"],
    ]);
    expect(rows[0]!.customer).toBe(rows[1]!.customer);
    // The idea is for our own table; no platform receives it.
    expect(JSON.stringify(bodies)).not.toContain("PL014");
    expect(rows[0]!.customer).toMatch(/^[0-9a-f]{32}$/);
  });

  it("prefers the ID the storefront kept over the last landing page", async () => {
    const { app } = setup();
    await shop(
      app,
      "orders/paid",
      order(2, {
        landing_site: "/?utm_campaign=PL015",
        note_attributes: [{ name: "_idea_id", value: "PL014" }],
      }),
    );
    expect((await ledger(app))[0]!.idea_id).toBe("PL014");
  });

  it("records a closed deal with the CRM's idea field, once", async () => {
    const { app } = setup();
    const body = JSON.stringify({
      Id: "006A",
      StageName: "Closed Won",
      Amount: 4200,
      Idea_ID__c: "PL014",
    });
    const sig = createHmac("sha256", SECRET).update(`${NOW}.${body}`).digest("hex");
    for (let i = 0; i < 2; i++) {
      await app.request("/crm/salesforce", {
        method: "POST",
        headers: { "x-timestamp": String(NOW), "x-signature": sig },
        body,
      });
    }
    expect((await ledger(app)).map((r) => [r.source, r.amount, r.idea_id])).toEqual([
      ["salesforce", 4200, "PL014"],
    ]);
  });

  it("takes sales from a server, not from a browser", async () => {
    const { app } = setup();
    const event = (id: string, source: string) => ({
      schema_version: 1,
      event_id: id,
      event_name: "Purchase",
      event_time: NOW,
      source,
      user: { external_id: "c1" },
      consent: { ad_storage: "denied", ad_user_data: "denied" },
      idea_id: "PL014",
      value: 10,
      currency: "AUD",
    });
    const post = (headers: Record<string, string>, body: unknown) =>
      app.request("/events", { method: "POST", headers, body: JSON.stringify(body) });
    await post({ origin: "https://shop.example" }, event("fake", "web"));
    await post(AUTH, event("real", "server"));
    expect((await ledger(app)).map((r) => r.payment_id)).toEqual(["real"]);
  });

  it("needs the admin token and pages through", async () => {
    const { app } = setup();
    expect((await app.request("/payments")).status).toBe(401);
    for (let i = 1; i <= 3; i++) await shop(app, "orders/paid", order(i));
    const first = await ledger(app, "?limit=2");
    const rest = await ledger(app, `?limit=2&after=${first.at(-1)!.seq}`);
    expect([first.length, rest.length]).toEqual([2, 1]);
  });
});
