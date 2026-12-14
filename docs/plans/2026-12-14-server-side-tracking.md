# server-side-tracking plan

Spec: docs/design.md. Executed inline with TDD, one commit per task.

Global constraints: Node 22.13+, TypeScript strict, zod, Hono, node:sqlite. No network calls in tests. Raw email or phone never appears in logs, queues or errors. Commit author Caleb Junwoo Park, no trailers.

1. Schema and identity: `EventSchema` (zod, `schema_version`), `normalizeEmail`, `normalizePhone` (E.164), `sha256Hex`. Known hash vectors.
2. Dedup and consent: `DedupStore` (node:sqlite, window in hours), `consentDecision(event, destination)`.
3. Destinations: `buildMetaCapi`, `buildGoogleEnhanced`, `buildGa4` from one event. Field names per platform docs; Meta phone without "+", Google with; Gmail dots removed for Google only.
4. Delivery: `deliver(event, destinations, transport)` with backoff on 429/5xx, no retry on 4xx, idempotency key, dead letters in sqlite, `replay()`.
5. CRM: `verifyHubspotV3`, `verifySalesforceHmac`, `fromHubspot`, `fromSalesforce` to `Lead`; `scoreLead`, `routeLead`, `nextStage`; customer stage → offline Purchase event.
6. Server and mocks: `/events`, `/crm/hubspot`, `/crm/salesforce`, `/replay`; mock platform server with failure injection.
7. Validation script, README from its output, CI, LICENSE.

Review focus: unicode and whitespace in emails; phone numbers without country code; duplicate within and just outside the window; platform returning 429 forever; webhook with valid body but stale timestamp.
