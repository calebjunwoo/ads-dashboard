import { createHmac, timingSafeEqual } from "node:crypto";
import { ideaIn } from "./idea.js";
import type { TrackingEvent } from "./schema.js";

export type Stage = "lead" | "mql" | "sql" | "opportunity" | "customer";
const ORDER: Stage[] = ["lead", "mql", "sql", "opportunity", "customer"];

/** One internal record for leads from either CRM. */
export type Lead = {
  crm: "hubspot" | "salesforce";
  crmId: string;
  email?: string;
  phone?: string;
  country?: string;
  employees?: number;
  stage: Stage;
  gclid?: string;
  /** Ads consent as stored in the CRM. Missing means not given. */
  adsConsent: boolean;
  value?: number;
  /** The idea that first brought this lead, from the form's hidden field. */
  ideaId?: string;
};

type Verified = { ok: true } | { ok: false; reason: string };
const MAX_AGE_MS = 5 * 60 * 1000;

function sameBytes(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** HubSpot signature v3: base64 HMAC-SHA256 of method + URL + body + timestamp, at most 5 minutes old. */
export function verifyHubspotV3(input: {
  secret: string;
  method: string;
  url: string;
  body: string;
  signature: string;
  timestampMs: number;
  nowMs: number;
}): Verified {
  if (!Number.isFinite(input.timestampMs)) return { ok: false, reason: "missing timestamp" };
  if (Math.abs(input.nowMs - input.timestampMs) > MAX_AGE_MS)
    return { ok: false, reason: "stale timestamp" };
  const expected = createHmac("sha256", input.secret)
    .update(`${input.method}${input.url}${input.body}${input.timestampMs}`)
    .digest("base64");
  return sameBytes(expected, input.signature)
    ? { ok: true }
    : { ok: false, reason: "bad signature" };
}

/**
 * Salesforce Flow callouts carry no signature of their own, so the Flow sends
 * X-Timestamp (seconds) and X-Signature: hex HMAC-SHA256 of "<timestamp>.<body>".
 */
export function verifySalesforce(input: {
  secret: string;
  body: string;
  signature: string;
  timestampSec: number;
  nowSec: number;
}): Verified {
  if (!Number.isFinite(input.timestampSec)) return { ok: false, reason: "missing timestamp" };
  if (Math.abs(input.nowSec - input.timestampSec) * 1000 > MAX_AGE_MS) {
    return { ok: false, reason: "stale timestamp" };
  }
  const expected = createHmac("sha256", input.secret)
    .update(`${input.timestampSec}.${input.body}`)
    .digest("hex");
  return sameBytes(expected, input.signature)
    ? { ok: true }
    : { ok: false, reason: "bad signature" };
}

const HUBSPOT_STAGES: Record<string, Stage> = {
  subscriber: "lead",
  lead: "lead",
  marketingqualifiedlead: "mql",
  salesqualifiedlead: "sql",
  opportunity: "opportunity",
  customer: "customer",
};

const SALESFORCE_STAGES: Record<string, Stage> = {
  "Open - Not Contacted": "lead",
  "Working - Contacted": "mql",
  Qualified: "sql",
  "Closed - Converted": "customer",
  "Closed Won": "customer",
};

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() !== ""
    ? v.trim()
    : typeof v === "number"
      ? String(v)
      : undefined;
}

function num(v: unknown): number | undefined {
  const n =
    typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : undefined;
}

function compact<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

/** Payload from a HubSpot workflow "Send a webhook" action: { objectId, properties }. */
export function fromHubspot(payload: unknown): Lead {
  const p = (payload ?? {}) as { objectId?: unknown; properties?: Record<string, unknown> };
  const id = str(p.objectId);
  if (!id) throw new Error("HubSpot payload has no objectId");
  const props = p.properties ?? {};
  return compact({
    crm: "hubspot" as const,
    crmId: id,
    email: str(props.email),
    phone: str(props.phone),
    country: str(props.country)?.toUpperCase(),
    employees: num(props.numberofemployees),
    stage: HUBSPOT_STAGES[str(props.lifecyclestage) ?? ""] ?? "lead",
    gclid: str(props.hs_google_click_id),
    adsConsent: str(props.ads_consent) === "true",
    value: num(props.amount),
    ideaId: ideaIn(props.idea_id),
  });
}

/** Payload from a Salesforce Flow HTTP callout with Lead or Opportunity fields. */
export function fromSalesforce(payload: unknown): Lead {
  const p = (payload ?? {}) as Record<string, unknown>;
  const id = str(p.Id);
  if (!id) throw new Error("Salesforce payload has no Id");
  return compact({
    crm: "salesforce" as const,
    crmId: id,
    email: str(p.Email),
    phone: str(p.Phone),
    country: str(p.Country)?.toUpperCase(),
    employees: num(p.NumberOfEmployees),
    stage: SALESFORCE_STAGES[str(p.Status) ?? str(p.StageName) ?? ""] ?? "lead",
    gclid: str(p.GCLID__c),
    adsConsent: p.Ads_Consent__c === true || str(p.Ads_Consent__c) === "true",
    value: num(p.Amount),
    ideaId: ideaIn(p.Idea_ID__c),
  });
}

/** 0 to 100 from contact completeness, company size and paid-click origin. Weights are illustrative. */
export function scoreLead(lead: Lead): number {
  let score = 0;
  if (lead.email) score += 15;
  if (lead.phone) score += 15;
  const size = lead.employees ?? 0;
  score += size >= 200 ? 40 : size >= 50 ? 25 : size >= 10 ? 10 : 0;
  if (lead.gclid) score += 15;
  if (ORDER.indexOf(lead.stage) >= ORDER.indexOf("mql")) score += 15;
  return Math.min(score, 100);
}

const REGIONS: Record<string, string> = {
  AU: "APAC",
  NZ: "APAC",
  KR: "APAC",
  JP: "APAC",
  SG: "APAC",
  GB: "EMEA",
  FR: "EMEA",
  DE: "EMEA",
  IE: "EMEA",
  NL: "EMEA",
  US: "AMER",
  CA: "AMER",
};

/** Owner from a "<REGION>:<enterprise|smb>" table, with `default` as the fallback. */
export function routeLead(lead: Lead, table: Record<string, string> & { default: string }): string {
  const region = REGIONS[lead.country ?? ""];
  const size = (lead.employees ?? 0) >= 200 ? "enterprise" : "smb";
  return (region && table[`${region}:${size}`]) || table.default;
}

/** Automatic promotion only from lead to mql. Later stages come from the CRM, and none go back. */
export function nextStage(current: Stage, score: number): Stage {
  return current === "lead" && score >= 60 ? "mql" : current;
}

/** A move to customer becomes an offline Purchase event for the ad platforms. */
export function conversionFromStageChange(
  lead: Lead,
  previous: Stage,
  currency: string,
  eventTime: number,
): { ok: true; event: TrackingEvent } | { ok: false; reason: string } {
  if (lead.stage !== "customer" || previous === "customer")
    return { ok: false, reason: "not a new customer" };
  if (lead.value === undefined) return { ok: false, reason: "customer without a deal value" };
  const consent = lead.adsConsent ? "granted" : "denied";
  return {
    ok: true,
    event: {
      schema_version: 1,
      event_id: `${lead.crm}:${lead.crmId}:customer`,
      event_name: "Purchase",
      event_time: eventTime,
      source: "crm",
      user: compact({
        email: lead.email,
        phone: lead.phone,
        country: lead.country,
        gclid: lead.gclid,
        external_id: `${lead.crm}:${lead.crmId}`,
      }),
      consent: { ad_storage: consent, ad_user_data: consent },
      ...(lead.ideaId ? { idea_id: lead.ideaId } : {}),
      value: lead.value,
      currency,
    },
  };
}
