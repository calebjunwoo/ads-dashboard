import { createHmac } from "node:crypto";
import { assertDateRange, normalizeGoogle, normalizeMeta, type Provider } from "@/lib/ads-core.mjs";
import { getConnection, type GoogleCredentials, type MetaCredentials } from "@/lib/connections";

const graphVersion = process.env.META_GRAPH_VERSION || "v27.0";
const googleVersion = process.env.GOOGLE_ADS_API_VERSION || "v26";

async function googleAccessToken(refreshToken: string) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: required("GOOGLE_CLIENT_ID"), client_secret: required("GOOGLE_CLIENT_SECRET"), refresh_token: refreshToken, grant_type: "refresh_token" }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error_description || body.error || "Google Ads access token refresh failed");
  return body.access_token as string;
}

async function googleHeaders(refreshToken: string, managerId?: string) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${await googleAccessToken(refreshToken)}`,
    "developer-token": required("GOOGLE_DEVELOPER_TOKEN"),
    "Content-Type": "application/json",
  };
  if (managerId) headers["login-customer-id"] = digits(managerId, "Google manager account ID");
  return headers;
}

export async function listAccounts(userId: string, provider: Provider) {
  const connected = await getConnection<GoogleCredentials | MetaCredentials>(userId, provider);
  if (!connected) return [];
  if (provider === "google") {
    const credentials = connected.credentials as GoogleCredentials;
    const response = await fetch(`https://googleads.googleapis.com/${googleVersion}/customers:listAccessibleCustomers`, { headers: await googleHeaders(credentials.refreshToken) });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error?.message || `Google Ads API error (${response.status})`);
    return (body.resourceNames || []).map((name: string) => ({ id: name.split("/").at(-1), name: `Google Ads ${name.split("/").at(-1)}` }));
  }
  const credentials = connected.credentials as MetaCredentials;
  if (credentials.expiresAt && credentials.expiresAt < Date.now()) throw new Error("Meta connection expired. Reconnect Meta Ads.");
  const proof = createHmac("sha256", required("META_APP_SECRET")).update(credentials.accessToken).digest("hex");
  let next: string | null = `https://graph.facebook.com/${graphVersion}/me/adaccounts?${new URLSearchParams({ fields: "id,name,account_id", limit: "100", appsecret_proof: proof })}`;
  const accounts: Array<{ id: string; name: string }> = [];
  while (next && accounts.length < 1000) {
    const response: Response = await fetch(next, { headers: { Authorization: `Bearer ${credentials.accessToken}` } });
    const body: any = await response.json();
    if (!response.ok) throw new Error(body.error?.message || `Meta Marketing API error (${response.status})`);
    accounts.push(...(body.data || []).map((row: any) => ({ id: row.account_id || row.id.replace(/^act_/, ""), name: row.name || row.id })));
    next = body.paging?.next || null;
    if (next && new URL(next).hostname !== "graph.facebook.com") throw new Error("Meta API returned an unexpected pagination host");
  }
  return accounts;
}

export async function fetchReport(userId: string, provider: Provider, params: { accountId: string; startDate: string; endDate: string; managerId?: string }) {
  assertDateRange(params.startDate, params.endDate);
  const connected = await getConnection<GoogleCredentials | MetaCredentials>(userId, provider);
  if (!connected) throw new Error(`Connect ${provider === "google" ? "Google Ads" : "Meta Ads"} first`);
  if (provider === "google") {
    const id = digits(params.accountId, "Google Ads customer ID");
    const credentials = connected.credentials as GoogleCredentials;
    const query = `SELECT segments.date, customer.currency_code, campaign.id, campaign.name, metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value FROM campaign WHERE segments.date BETWEEN '${params.startDate}' AND '${params.endDate}' ORDER BY segments.date`;
    const headers = await googleHeaders(credentials.refreshToken, params.managerId);
    const rows: Record<string, any>[] = [];
    const seen = new Set<string>();
    let pageToken: string | undefined;
    do {
      const response = await fetch(`https://googleads.googleapis.com/${googleVersion}/customers/${id}/googleAds:search`, {
        method: "POST", headers, body: JSON.stringify({ query, ...(pageToken ? { pageToken } : {}) }), signal: AbortSignal.timeout(15_000),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error?.message || `Google Ads API error (${response.status})`);
      rows.push(...(body.results || []));
      pageToken = body.nextPageToken || undefined;
      if (pageToken && (seen.has(pageToken) || rows.length >= 100_000)) throw new Error("Report exceeds the safe result limit. Choose a shorter date range.");
      if (pageToken) seen.add(pageToken);
    } while (pageToken);
    return normalizeGoogle(rows);
  }
  const id = digits(params.accountId, "Meta Ads account ID");
  const credentials = connected.credentials as MetaCredentials;
  if (credentials.expiresAt && credentials.expiresAt < Date.now()) throw new Error("Meta connection expired. Reconnect Meta Ads.");
  const proof = createHmac("sha256", required("META_APP_SECRET")).update(credentials.accessToken).digest("hex");
  let next: string | null = `https://graph.facebook.com/${graphVersion}/act_${id}/insights?${new URLSearchParams({ fields: "campaign_name,campaign_id,account_currency,date_start,spend,impressions,clicks,actions,action_values", level: "campaign", time_increment: "1", time_range: JSON.stringify({ since: params.startDate, until: params.endDate }), limit: "500", appsecret_proof: proof })}`;
  const rows: Record<string, any>[] = [];
  while (next && rows.length < 10_000) {
    const response: Response = await fetch(next, { headers: { Authorization: `Bearer ${credentials.accessToken}` }, signal: AbortSignal.timeout(15_000) });
    const body: any = await response.json();
    if (!response.ok) throw new Error(body.error?.message || `Meta Marketing API error (${response.status})`);
    rows.push(...(body.data || []));
    next = body.paging?.next || null;
    if (next && new URL(next).hostname !== "graph.facebook.com") throw new Error("Meta API returned an unexpected pagination host");
  }
  if (next) throw new Error("Report exceeds the safe result limit. Choose a shorter date range.");
  return normalizeMeta(rows);
}

export function digits(value: string, label: string) {
  const cleaned = value.replace(/^act_/, "").replace(/-/g, "");
  if (!/^\d{5,20}$/.test(cleaned)) throw new Error(`${label} must contain digits only`);
  return cleaned;
}

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not configured`);
  return value;
}
