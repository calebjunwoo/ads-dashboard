import { timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { Hono } from "hono";
import {
  conversionFromStageChange,
  fromHubspot,
  fromSalesforce,
  type Lead,
  nextStage,
  routeLead,
  type Stage,
  scoreLead,
  verifyHubspotV3,
  verifySalesforce,
} from "./crm.js";
import { type DeliveryDeps, deliver, replay } from "./delivery.js";
import { parseEvent } from "./schema.js";

const MAX_BATCH = 100;

/** Last known stage per CRM record, so a repeated webhook does not send a second conversion. */
export class LeadStateStore {
  private readonly db: DatabaseSync;
  constructor(path = ":memory:") {
    this.db = new DatabaseSync(path);
    this.db.exec("CREATE TABLE IF NOT EXISTS leads (key TEXT PRIMARY KEY, stage TEXT)");
  }
  get(key: string): Stage | undefined {
    const row = this.db.prepare("SELECT stage FROM leads WHERE key = ?").get(key) as
      | { stage: Stage }
      | undefined;
    return row?.stage;
  }
  set(key: string, stage: Stage): void {
    this.db.prepare("INSERT OR REPLACE INTO leads (key, stage) VALUES (?, ?)").run(key, stage);
  }
}

export type AppDeps = DeliveryDeps & {
  leads: LeadStateStore;
  hubspotSecret: string;
  salesforceSecret: string;
  adminToken: string;
  /** Public base URL HubSpot signs, e.g. https://hooks.example */
  publicUrl: string;
  currency: string;
  routing: Record<string, string> & { default: string };
  now: () => number;
  log: (line: string) => void;
};

function tokenMatches(header: string | undefined, token: string): boolean {
  const given = Buffer.from(header?.replace(/^Bearer /, "") ?? "");
  const want = Buffer.from(token);
  return token !== "" && given.length === want.length && timingSafeEqual(given, want);
}

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();

  app.post("/events", async (c) => {
    let input: unknown;
    try {
      input = JSON.parse(await c.req.text());
    } catch {
      return c.json({ error: "body is not JSON" }, 400);
    }
    const items = Array.isArray(input) ? input : [input];
    if (items.length > MAX_BATCH) return c.json({ error: `at most ${MAX_BATCH} events` }, 413);

    const rejected: { index: number; reason: string }[] = [];
    const results = [];
    for (const [index, item] of items.entries()) {
      const parsed = parseEvent(item);
      if (!parsed.ok) {
        rejected.push({ index, reason: parsed.reason });
        continue;
      }
      const report = await deliver(parsed.event, deps);
      // Log ids and outcomes only; personal data never reaches the log.
      deps.log(
        JSON.stringify({
          event_id: parsed.event.event_id,
          event_name: parsed.event.event_name,
          duplicate: report.duplicate,
          outcomes: report.results.map((r) => `${r.destination}:${r.outcome}`),
        }),
      );
      results.push({ event_id: parsed.event.event_id, ...report });
    }
    return c.json({ accepted: results.length, rejected, results }, 202);
  });

  async function handleLead(lead: Lead) {
    const key = `${lead.crm}:${lead.crmId}`;
    const previous = deps.leads.get(key) ?? "lead";
    const score = scoreLead(lead);
    const stage = nextStage(lead.stage, score);
    const owner = routeLead(lead, deps.routing);
    let conversion = "none";
    const built = conversionFromStageChange(
      { ...lead, stage },
      previous,
      deps.currency,
      Math.floor(deps.now() / 1000),
    );
    if (built.ok) {
      const report = await deliver(built.event, deps);
      conversion = report.duplicate ? "duplicate" : "sent";
    }
    deps.leads.set(key, stage);
    deps.log(
      JSON.stringify({ crm: lead.crm, crm_id: lead.crmId, stage, owner, score, conversion }),
    );
    return { owner, score, stage, conversion };
  }

  app.post("/crm/hubspot", async (c) => {
    const body = await c.req.text();
    const verified = verifyHubspotV3({
      secret: deps.hubspotSecret,
      method: "POST",
      url: `${deps.publicUrl}/crm/hubspot`,
      body,
      signature: c.req.header("x-hubspot-signature-v3") ?? "",
      timestampMs: Number(c.req.header("x-hubspot-request-timestamp")),
      nowMs: deps.now(),
    });
    if (!verified.ok) return c.json({ error: verified.reason }, 401);
    try {
      return c.json(await handleLead(fromHubspot(JSON.parse(body))));
    } catch (e) {
      return c.json({ error: (e as Error).message }, 400);
    }
  });

  app.post("/crm/salesforce", async (c) => {
    const body = await c.req.text();
    const verified = verifySalesforce({
      secret: deps.salesforceSecret,
      body,
      signature: c.req.header("x-signature") ?? "",
      timestampSec: Number(c.req.header("x-timestamp")),
      nowSec: Math.floor(deps.now() / 1000),
    });
    if (!verified.ok) return c.json({ error: verified.reason }, 401);
    try {
      return c.json(await handleLead(fromSalesforce(JSON.parse(body))));
    } catch (e) {
      return c.json({ error: (e as Error).message }, 400);
    }
  });

  app.post("/replay", async (c) => {
    if (!tokenMatches(c.req.header("authorization"), deps.adminToken)) {
      return c.json({ error: "unauthorized" }, 401);
    }
    return c.json(await replay(deps));
  });

  return app;
}
