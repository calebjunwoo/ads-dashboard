import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { AUTH, setup } from "./helpers.js";

const SECRET = "s3cret";
const NOW = 1765700000;

const purchase = {
  schema_version: 1,
  event_id: "e1",
  event_name: "Purchase",
  event_time: NOW,
  source: "web",
  user: { email: "jane@example.com", gclid: "g", ga_client_id: "1.1" },
  consent: { ad_storage: "granted", ad_user_data: "granted" },
  value: 10,
  currency: "AUD",
};

describe("POST /events", () => {
  it("accepts a batch, rejects the invalid one with a reason, and logs no personal data", async () => {
    const { app, logs } = setup();
    const res = await app.request("/events", {
      method: "POST",
      body: JSON.stringify([purchase, { ...purchase, event_id: "e2", value: undefined }]),
      headers: { ...AUTH, "content-type": "application/json" },
    });
    expect(res.status).toBe(202);
    const body = (await res.json()) as any;
    expect(body.accepted).toBe(1);
    expect(body.rejected).toEqual([
      { index: 1, reason: "value: Purchase needs value and currency" },
    ]);
    expect(logs.join("\n")).not.toMatch(/jane/);
    expect(logs.join("\n")).toMatch(/e1/);
  });

  it("returns 400 for a body that is not JSON and 413 for too many events", async () => {
    const { app } = setup();
    expect(
      (await app.request("/events", { method: "POST", headers: AUTH, body: "{" })).status,
    ).toBe(400);
    const many = Array.from({ length: 101 }, (_, i) => ({ ...purchase, event_id: `x${i}` }));
    expect(
      (await app.request("/events", { method: "POST", headers: AUTH, body: JSON.stringify(many) }))
        .status,
    ).toBe(413);
  });
});

function hubspotRequest(payload: object, ts = NOW * 1000) {
  const body = JSON.stringify(payload);
  const sig = createHmac("sha256", SECRET)
    .update(`POSThttps://hooks.example/crm/hubspot${body}${ts}`)
    .digest("base64");
  return {
    method: "POST",
    body,
    headers: { "x-hubspot-signature-v3": sig, "x-hubspot-request-timestamp": String(ts) },
  };
}

describe("CRM webhooks", () => {
  it("routes a HubSpot lead and sends a Purchase when it becomes a customer", async () => {
    const { app, sent } = setup();
    const lead = {
      objectId: 7,
      properties: {
        email: "a@b.co",
        country: "KR",
        numberofemployees: "500",
        ads_consent: "true",
        hs_google_click_id: "g",
      },
    };
    const first = (await (await app.request("/crm/hubspot", hubspotRequest(lead))).json()) as any;
    expect(first).toMatchObject({ owner: "mina", stage: "mql", conversion: "none" });

    const won = {
      ...lead,
      properties: { ...lead.properties, lifecyclestage: "customer", amount: "3000" },
    };
    const second = (await (await app.request("/crm/hubspot", hubspotRequest(won))).json()) as any;
    expect(second.conversion).toBe("sent");
    expect(sent).toContain("meta:hubspot:7:customer");

    const again = (await (await app.request("/crm/hubspot", hubspotRequest(won))).json()) as any;
    expect(again.conversion).toBe("none");
  });

  it("rejects a bad or stale HubSpot signature with 401", async () => {
    const { app } = setup();
    const req = hubspotRequest({ objectId: 1 });
    expect((await app.request("/crm/hubspot", { ...req, body: `${req.body} ` })).status).toBe(401);
    expect(
      (await app.request("/crm/hubspot", hubspotRequest({ objectId: 1 }, NOW * 1000 - 600_000)))
        .status,
    ).toBe(401);
  });

  it("accepts a signed Salesforce callout", async () => {
    const { app } = setup();
    const body = JSON.stringify({ Id: "00Q1", Country: "BR" });
    const sig = createHmac("sha256", SECRET).update(`${NOW}.${body}`).digest("hex");
    const res = await app.request("/crm/salesforce", {
      method: "POST",
      body,
      headers: { "x-signature": sig, "x-timestamp": String(NOW) },
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as any).owner).toBe("queue");
  });
});

describe("POST /replay", () => {
  it("needs the admin token and resends dead letters", async () => {
    const { app } = setup([500, 500, 500, 500, 500, 500, 200]);
    await app.request("/events", { method: "POST", headers: AUTH, body: JSON.stringify(purchase) });
    expect((await app.request("/replay", { method: "POST" })).status).toBe(401);
    const res = await app.request("/replay", {
      method: "POST",
      headers: { authorization: "Bearer admin-token" },
    });
    expect(await res.json()).toEqual({ delivered: 3, stillFailing: 0 });
  });
});
