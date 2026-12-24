import { createHmac } from "node:crypto";
import { chunkRange, normalizeGoogleAds, normalizeGoogleAssetGroups, normalizeMetaAds, type AdDetailRow } from "@/lib/ad-detail-core.mjs";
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

/** Every page of a GAQL query. */
async function googleSearch(customerId: string, query: string, headers: Record<string, string>) {
  const rows: Record<string, any>[] = [];
  const seen = new Set<string>();
  let pageToken: string | undefined;
  do {
    const response = await fetch(`https://googleads.googleapis.com/${googleVersion}/customers/${customerId}/googleAds:search`, {
      method: "POST", headers, body: JSON.stringify({ query, ...(pageToken ? { pageToken } : {}) }), signal: AbortSignal.timeout(15_000),
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error?.message || `Google Ads API error (${response.status})`);
    rows.push(...(body.results || []));
    pageToken = body.nextPageToken || undefined;
    if (pageToken && (seen.has(pageToken) || rows.length >= 100_000)) throw new Error("Report exceeds the safe result limit. Choose a shorter date range.");
    if (pageToken) seen.add(pageToken);
  } while (pageToken);
  return rows;
}

/** Every page of a Graph API listing. */
async function metaPages(first: string, accessToken: string, max: number) {
  const rows: Record<string, any>[] = [];
  let next: string | null = first;
  while (next && rows.length < max) {
    const response: Response = await fetch(next, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(30_000) });
    const body: any = await response.json();
    if (!response.ok) throw new Error(body.error?.message || `Meta Marketing API error (${response.status})`);
    rows.push(...(body.data || []));
    next = body.paging?.next || null;
    if (next && new URL(next).hostname !== "graph.facebook.com") throw new Error("Meta API returned an unexpected pagination host");
  }
  if (next) throw new Error("Report exceeds the safe result limit. Choose a shorter date range.");
  return rows;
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
    return normalizeGoogle(await googleSearch(id, query, headers));
  }
  const id = digits(params.accountId, "Meta Ads account ID");
  const credentials = connected.credentials as MetaCredentials;
  if (credentials.expiresAt && credentials.expiresAt < Date.now()) throw new Error("Meta connection expired. Reconnect Meta Ads.");
  const proof = createHmac("sha256", required("META_APP_SECRET")).update(credentials.accessToken).digest("hex");
  const next = `https://graph.facebook.com/${graphVersion}/act_${id}/insights?${new URLSearchParams({ fields: "campaign_name,campaign_id,account_currency,date_start,spend,impressions,clicks,actions,action_values", level: "campaign", time_increment: "1", time_range: JSON.stringify({ since: params.startDate, until: params.endDate }), limit: "500", appsecret_proof: proof })}`;
  return normalizeMeta(await metaPages(next, credentials.accessToken, 10_000));
}

// At level=ad, Meta leaves deleted ads out unless every status is asked for by name, though their spend stays in the campaign's total.
const META_STATUSES = ["ACTIVE", "PAUSED", "DELETED", "PENDING_REVIEW", "DISAPPROVED", "PREAPPROVED", "PENDING_BILLING_INFO", "CAMPAIGN_PAUSED", "ARCHIVED", "ADSET_PAUSED", "IN_PROCESS", "WITH_ISSUES"];

/** Spend per day and ad, with the links that carry the idea's ID. Ads that spent nothing are left out. */
export async function fetchAdDetail(userId: string, provider: Provider, params: { accountId: string; startDate: string; endDate: string; managerId?: string }): Promise<AdDetailRow[]> {
  assertDateRange(params.startDate, params.endDate);
  const connected = await getConnection<GoogleCredentials | MetaCredentials>(userId, provider);
  if (!connected) throw new Error(`Connect ${provider === "google" ? "Google Ads" : "Meta Ads"} first`);
  const out: AdDetailRow[] = [];
  if (provider === "google") {
    const id = digits(params.accountId, "Google Ads customer ID");
    const headers = await googleHeaders((connected.credentials as GoogleCredentials).refreshToken, params.managerId);
    const shared = "segments.date, metrics.cost_micros, campaign.id, campaign.name, campaign.final_url_suffix, campaign.tracking_url_template, campaign.url_custom_parameters, customer.final_url_suffix, customer.tracking_url_template";
    for (const r of chunkRange(params)) {
      const where = `WHERE segments.date BETWEEN '${r.startDate}' AND '${r.endDate}' AND metrics.cost_micros > 0`;
      out.push(...normalizeGoogleAds(await googleSearch(id, `SELECT ${shared}, ad_group.id, ad_group.name, ad_group.final_url_suffix, ad_group.tracking_url_template, ad_group.url_custom_parameters, ad_group_ad.ad.id, ad_group_ad.ad.name, ad_group_ad.ad.final_urls, ad_group_ad.ad.final_url_suffix, ad_group_ad.ad.tracking_url_template, ad_group_ad.ad.url_custom_parameters FROM ad_group_ad ${where}`, headers)));
      out.push(...normalizeGoogleAssetGroups(await googleSearch(id, `SELECT ${shared}, asset_group.id, asset_group.name, asset_group.final_urls, asset_group.final_url_suffix FROM asset_group ${where}`, headers)));
    }
    return out;
  }
  const id = digits(params.accountId, "Meta Ads account ID");
  const { accessToken, expiresAt } = connected.credentials as MetaCredentials;
  if (expiresAt && expiresAt < Date.now()) throw new Error("Meta connection expired. Reconnect Meta Ads.");
  const proof = createHmac("sha256", required("META_APP_SECRET")).update(accessToken).digest("hex");
  const rows: Record<string, any>[] = [];
  for (const r of chunkRange(params)) {
    const filtering = JSON.stringify([{ field: "ad.effective_status", operator: "IN", value: META_STATUSES }, { field: "spend", operator: "GREATER_THAN", value: 0 }]);
    rows.push(...await metaPages(`https://graph.facebook.com/${graphVersion}/act_${id}/insights?${new URLSearchParams({ level: "ad", fields: "ad_id,ad_name,adset_name,campaign_id,campaign_name,date_start,spend", time_increment: "1", time_range: JSON.stringify({ since: r.startDate, until: r.endDate }), filtering, limit: "500", appsecret_proof: proof })}`, accessToken, 100_000));
  }
  const creatives = new Map<string, Record<string, any>>();
  const ids = [...new Set(rows.map(r => String(r.ad_id)))];
  const fields = "creative{url_tags,object_story_spec{link_data{link},template_data{link},video_data{call_to_action}},asset_feed_spec{link_urls}}";
  for (let i = 0; i < ids.length; i += 50) {
    const response = await fetch(`https://graph.facebook.com/${graphVersion}/?${new URLSearchParams({ ids: ids.slice(i, i + 50).join(","), fields, appsecret_proof: proof })}`, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(30_000) });
    if (!response.ok) continue; // one unreadable ad fails its batch: those links show as unchecked, the spend is still right
    for (const [adId, ad] of Object.entries<any>(await response.json())) if (ad?.creative) creatives.set(adId, ad.creative);
  }
  return normalizeMetaAds(rows, creatives);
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
