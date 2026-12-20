# server-side-tracking: design

Status: approved 2026-12-14.

## Why

The CV says I set up the Meta Conversions API for about 50 clients and built lead routing and lifecycle automation. None of the public repos show that work. This repo is a public, sample-data version of the pipeline I used: a server that takes conversion events from a site and a CRM, checks them, and sends them to ad platforms in the format each one expects.

An engineer reviewing it should be able to answer three questions from the code: are events counted once, is personal data handled correctly, and what happens when a platform is down.

## Goals

- One event schema for Purchase, Lead, CompleteRegistration and a CRM stage change, versioned, with events that fail it rejected and logged with the reason.
- Deduplication of the browser pixel and the server event by `event_id`, within a configurable window.
- Request builders for the Meta Conversions API, Google Ads enhanced conversions and the GA4 Measurement Protocol, each tested against the documented field names.
- Email and phone normalised before SHA-256 hashing (lowercase, trimmed, E.164 phone), as the platforms require. Raw values never reach a log or a queue.
- Consent: events without ad-storage consent are not sent to ad platforms; the decision is recorded.
- Retries with backoff for 5xx and 429, no retry for 4xx, an idempotency key per event, and a dead-letter store that can be replayed.
- CRM webhook endpoints for HubSpot (v3 signature) and Salesforce (JSON from a Flow HTTP callout, HMAC with a shared secret). Both map to one internal lead record. The handler scores a lead, assigns an owner by region and size, and moves the lifecycle stage. A stage change to "customer" becomes an offline conversion event.
- A validation script on simulated traffic that reports duplicate rate before and after dedup, hash correctness against known vectors, events blocked by consent, and delivery under injected platform failures. The README table is its unedited output.

## Non-goals

- No calls to real ad accounts. Meta runs only with a test event code if a token is supplied; everything else goes to local mock servers. The default run needs no credentials.
- No tag manager container, no browser SDK beyond a small example page.
- Not a hosted product. No user accounts or dashboard.

## Anti-goals

- Any secret, token or real customer data in the repo or its history.
- Claims about match rates or revenue that the simulation cannot support.

## Approaches considered

1. **TypeScript service (Node, Hono or Fastify) with SQLite for the dedup window and dead letters.** Close to how this is usually deployed (a small server or an edge function), typed schemas with zod, easy to test. Chosen.
2. Python with FastAPI. Matches the analysis repos, but MarTech teams more often run this layer in TypeScript, and ads-mcp-server already shows TypeScript MCP work; this adds a different kind of TypeScript.
3. A Cloudflare Worker with KV. Realistic for edge tracking, but harder to run locally and test without an account.

## Shape

```
src/
  schema/        zod event schemas, version field, normalisation
  identity/      email and phone normalisation, hashing
  dedup/         event_id window store (SQLite)
  consent/       consent rules
  destinations/  meta-capi, google-enhanced-conversions, ga4-mp request builders
  delivery/      queue, retry and backoff, dead letters, replay
  crm/           hubspot and salesforce adapters, signature checks, lead scoring, routing, lifecycle
  server.ts      HTTP endpoints: /events, /crm/hubspot, /crm/salesforce, /replay
mock/            local mock endpoints for each platform, with failure injection
scripts/validate.ts
```

## Left to the builder

Exact scoring weights, the routing table, the dedup window default (proposed 48 hours), and the HTTP framework choice between Hono and Fastify.

## Decisions from review

- CRMs: HubSpot and Salesforce, both behind one internal lead record.
- README wording about client use: one general sentence, "A private version of this pipeline is in use across more than 50 client accounts." No client names, platforms per client or results.
