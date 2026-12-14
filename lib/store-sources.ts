import { getConnection, type GoogleCredentials, type ShopifyCredentials } from "@/lib/connections";
import { aggregateShopifyOrders, normalizeGa4Report, parseFrankfurter, type Rate } from "@/lib/store-core.mjs";

const shopifyVersion = process.env.SHOPIFY_API_VERSION || "2026-10";
const SHOP = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;

async function googleToken(userId: string) {
  const connected = await getConnection<GoogleCredentials>(userId, "ga4");
  if (!connected) throw new Error("Connect Google Analytics first");
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID || "", client_secret: process.env.GOOGLE_CLIENT_SECRET || "", refresh_token: connected.credentials.refreshToken, grant_type: "refresh_token" }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error_description || body.error || "Google Analytics token refresh failed");
  return body.access_token as string;
}

/** GA4 properties the connected Google user can read. */
export async function listGa4Properties(userId: string) {
  const token = await googleToken(userId);
  const out: Array<{ id: string; name: string }> = [];
  let pageToken = "";
  do {
    const url = new URL("https://analyticsadmin.googleapis.com/v1beta/accountSummaries");
    url.searchParams.set("pageSize", "200");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error?.message || `Google Analytics Admin API error (${response.status})`);
    for (const account of body.accountSummaries || []) {
      for (const p of account.propertySummaries || []) out.push({ id: String(p.property).split("/").at(-1)!, name: `${p.displayName} (${account.displayName})` });
    }
    pageToken = body.nextPageToken || "";
  } while (pageToken && out.length < 2000);
  return out;
}

/** Daily sessions, purchases and purchase revenue from GA4, in the property's currency. */
export async function fetchGa4Days(userId: string, propertyId: string, range: { startDate: string; endDate: string }) {
  if (!/^\d{3,20}$/.test(propertyId)) throw new Error("GA4 property ID must contain digits only");
  const token = await googleToken(userId);
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const property = await fetch(`https://analyticsadmin.googleapis.com/v1beta/properties/${propertyId}`, { headers, signal: AbortSignal.timeout(15_000) });
  const meta = await property.json();
  if (!property.ok) throw new Error(meta.error?.message || `Google Analytics Admin API error (${property.status})`);
  const response = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`, {
    method: "POST", headers, signal: AbortSignal.timeout(20_000),
    body: JSON.stringify({ dateRanges: [range], dimensions: [{ name: "date" }], metrics: [{ name: "sessions" }, { name: "ecommercePurchases" }, { name: "purchaseRevenue" }], limit: 1000 }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message || `Google Analytics Data API error (${response.status})`);
  return normalizeGa4Report(body).map(d => ({ ...d, currency: meta.currencyCode ?? null }));
}

export function checkShopDomain(shop: string) {
  const value = shop.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  if (!SHOP.test(value)) throw new Error("Enter the store's .myshopify.com domain");
  return value;
}

async function shopifyQuery(creds: ShopifyCredentials, query: string, variables: Record<string, unknown> = {}) {
  const response = await fetch(`https://${checkShopDomain(creds.shop)}/admin/api/${shopifyVersion}/graphql.json`, {
    method: "POST", headers: { "X-Shopify-Access-Token": creds.accessToken, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(20_000),
  });
  const body = await response.json();
  if (!response.ok || body.errors) throw new Error(body.errors?.[0]?.message || body.errors || `Shopify API error (${response.status})`);
  return body.data;
}

/** Confirms a custom-app token works and returns the shop's name and currency. */
export async function describeShop(creds: ShopifyCredentials) {
  const data = await shopifyQuery(creds, "{ shop { name currencyCode ianaTimezone } }");
  return data.shop as { name: string; currencyCode: string; ianaTimezone: string };
}

const ORDERS = `query Orders($q: String!, $after: String) {
  orders(first: 250, after: $after, query: $q, sortKey: CREATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes { createdAt test cancelledAt currentTotalPriceSet { shopMoney { amount currencyCode } } }
  }
}`;

/** Daily orders and revenue (after refunds) on the instance's calendar. */
export async function fetchShopifyDays(userId: string, range: { startDate: string; endDate: string }, timeZone: string) {
  const connected = await getConnection<ShopifyCredentials>(userId, "shopify");
  if (!connected) throw new Error("Connect Shopify first");
  // Shopify reads these dates in the shop's time zone; widen by a day and trim after grouping.
  const from = new Date(Date.parse(`${range.startDate}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const to = new Date(Date.parse(`${range.endDate}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const orders: Array<Record<string, unknown>> = [];
  let after: string | null = null;
  do {
    const data = await shopifyQuery(connected.credentials, ORDERS, { q: `created_at:>=${from} created_at:<=${to}`, after });
    orders.push(...data.orders.nodes);
    after = data.orders.pageInfo.hasNextPage ? data.orders.pageInfo.endCursor : null;
    if (orders.length > 200_000) throw new Error("Too many orders for one sync window");
  } while (after);
  return aggregateShopifyOrders(orders, timeZone).filter(d => d.date >= range.startDate && d.date <= range.endDate);
}

/** ECB reference rates (via Frankfurter) for a date range, EUR-based. */
export async function fetchEcbRates(startDate: string, endDate: string): Promise<Rate[]> {
  const response = await fetch(`https://api.frankfurter.dev/v1/${startDate}..${endDate}?base=EUR`, { signal: AbortSignal.timeout(15_000) });
  const body = await response.json();
  if (!response.ok) throw new Error(`Exchange-rate service error (${response.status})`);
  return parseFrankfurter(body);
}
