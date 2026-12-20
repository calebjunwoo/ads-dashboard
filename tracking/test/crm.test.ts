import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  conversionFromStageChange,
  fromHubspot,
  fromSalesforce,
  type Lead,
  nextStage,
  routeLead,
  scoreLead,
  verifyHubspotV3,
  verifySalesforce,
} from "../src/crm.js";

const SECRET = "test-secret";

describe("HubSpot v3 signature", () => {
  const body = JSON.stringify({ objectId: 1 });
  const url = "https://hooks.example/crm/hubspot";
  const ts = 1765700000000;
  const sig = createHmac("sha256", SECRET).update(`POST${url}${body}${ts}`).digest("base64");

  it("accepts a fresh, correct signature", () => {
    expect(
      verifyHubspotV3({
        secret: SECRET,
        method: "POST",
        url,
        body,
        signature: sig,
        timestampMs: ts,
        nowMs: ts + 1000,
      }),
    ).toEqual({ ok: true });
  });
  it("rejects a changed body", () => {
    expect(
      verifyHubspotV3({
        secret: SECRET,
        method: "POST",
        url,
        body: `${body} `,
        signature: sig,
        timestampMs: ts,
        nowMs: ts,
      }).ok,
    ).toBe(false);
  });
  it("rejects a valid signature older than five minutes", () => {
    const r = verifyHubspotV3({
      secret: SECRET,
      method: "POST",
      url,
      body,
      signature: sig,
      timestampMs: ts,
      nowMs: ts + 301_000,
    });
    expect(r).toEqual({ ok: false, reason: "stale timestamp" });
  });
});

describe("Salesforce signature", () => {
  const body = JSON.stringify({ Id: "00Q1" });
  const ts = 1765700000;
  const sig = createHmac("sha256", SECRET).update(`${ts}.${body}`).digest("hex");
  it("accepts a correct signature and rejects a wrong one", () => {
    expect(
      verifySalesforce({ secret: SECRET, body, signature: sig, timestampSec: ts, nowSec: ts }).ok,
    ).toBe(true);
    expect(
      verifySalesforce({ secret: SECRET, body, signature: "00", timestampSec: ts, nowSec: ts }).ok,
    ).toBe(false);
  });
});

describe("adapters", () => {
  it("maps a HubSpot workflow payload to a lead", () => {
    const lead = fromHubspot({
      objectId: 501,
      properties: {
        email: "a@corp.example",
        phone: "+61 412 345 678",
        country: "AU",
        numberofemployees: "250",
        lifecyclestage: "marketingqualifiedlead",
        hs_google_click_id: "g1",
        ads_consent: "true",
        amount: "1200",
      },
    });
    expect(lead).toEqual({
      crm: "hubspot",
      crmId: "501",
      email: "a@corp.example",
      phone: "+61 412 345 678",
      country: "AU",
      employees: 250,
      stage: "mql",
      gclid: "g1",
      adsConsent: true,
      value: 1200,
    });
  });

  it("maps a Salesforce Flow payload to a lead, with consent off by default", () => {
    const lead = fromSalesforce({
      Id: "00Q9",
      Email: "b@shop.example",
      Country: "us",
      NumberOfEmployees: 12,
      Status: "Closed - Converted",
    });
    expect(lead).toMatchObject({
      crm: "salesforce",
      crmId: "00Q9",
      country: "US",
      employees: 12,
      stage: "customer",
      adsConsent: false,
    });
  });

  it("rejects a payload without an id", () => {
    expect(() => fromHubspot({ properties: {} })).toThrow(/objectId/);
    expect(() => fromSalesforce({})).toThrow(/Id/);
  });
});

const base: Lead = { crm: "hubspot", crmId: "1", stage: "lead", adsConsent: true };

describe("scoring and routing", () => {
  it("scores a larger company with contact details above a bare lead", () => {
    const rich = scoreLead({
      ...base,
      email: "x@y.z",
      phone: "+15555550100",
      employees: 300,
      gclid: "g",
    });
    expect(rich).toBeGreaterThan(scoreLead(base));
    expect(rich).toBeLessThanOrEqual(100);
  });

  it("routes by region and size, with a fallback owner", () => {
    const table = { "APAC:enterprise": "mina", "AMER:smb": "sam", default: "queue" };
    expect(routeLead({ ...base, country: "KR", employees: 500 }, table)).toBe("mina");
    expect(routeLead({ ...base, country: "US", employees: 20 }, table)).toBe("sam");
    expect(routeLead({ ...base, country: "BR" }, table)).toBe("queue");
  });

  it("promotes a high-scoring lead to mql but never moves a stage backward", () => {
    expect(nextStage("lead", 80)).toBe("mql");
    expect(nextStage("lead", 20)).toBe("lead");
    expect(nextStage("sql", 0)).toBe("sql");
  });
});

describe("offline conversions", () => {
  it("turns a move to customer into a Purchase event", () => {
    const r = conversionFromStageChange(
      { ...base, stage: "customer", email: "c@d.e", value: 900 },
      "sql",
      "AUD",
      1765700000,
    );
    expect(r.ok && r.event).toMatchObject({
      event_id: "hubspot:1:customer",
      event_name: "Purchase",
      source: "crm",
      value: 900,
      currency: "AUD",
      consent: { ad_storage: "granted", ad_user_data: "granted" },
    });
  });

  it("does nothing for other stage moves or a customer without a deal value", () => {
    expect(conversionFromStageChange({ ...base, stage: "mql" }, "lead", "AUD", 1).ok).toBe(false);
    const r = conversionFromStageChange({ ...base, stage: "customer" }, "sql", "AUD", 1);
    expect(r).toEqual({ ok: false, reason: "customer without a deal value" });
  });

  it("carries denied consent through", () => {
    const r = conversionFromStageChange(
      { ...base, adsConsent: false, stage: "customer", value: 5 },
      "sql",
      "AUD",
      1,
    );
    expect(r.ok && r.event.consent).toEqual({ ad_storage: "denied", ad_user_data: "denied" });
  });
});

describe("missing timestamps", () => {
  it("are rejected before the signature is checked", () => {
    expect(
      verifyHubspotV3({
        secret: SECRET,
        method: "POST",
        url: "u",
        body: "",
        signature: "",
        timestampMs: Number.NaN,
        nowMs: 1,
      }),
    ).toEqual({ ok: false, reason: "missing timestamp" });
    expect(
      verifySalesforce({
        secret: SECRET,
        body: "",
        signature: "",
        timestampSec: Number.NaN,
        nowSec: 1,
      }),
    ).toEqual({ ok: false, reason: "missing timestamp" });
  });
});
