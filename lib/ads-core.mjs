import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

function keyFromEnv() {
  const raw = process.env.ADS_TOKEN_ENCRYPTION_KEY || "";
  if (!/^[a-f\d]{64}$/i.test(raw)) throw new Error("ADS_TOKEN_ENCRYPTION_KEY must be 64 hex characters");
  return Buffer.from(raw, "hex");
}

export function encryptSecret(value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFromEnv(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return [iv.toString("hex"), cipher.getAuthTag().toString("hex"), encrypted.toString("hex")].join(".");
}

export function decryptSecret(value) {
  const [iv, tag, encrypted] = value.split(".");
  if (!iv || !tag || !encrypted) throw new Error("Encrypted token record is malformed");
  const decipher = createDecipheriv("aes-256-gcm", keyFromEnv(), Buffer.from(iv, "hex"));
  decipher.setAuthTag(Buffer.from(tag, "hex"));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(encrypted, "hex")), decipher.final()]).toString("utf8"));
}

const n = value => Number(value || 0) || 0;
// These categories overlap: select a canonical category, never add rollups to subsets.
const actionValue = (items, types) => {
  for (const type of types) {
    const item = items.find(item => item.action_type === type);
    if (item) return n(item.value);
  }
  return null;
};

export function normalizeGoogle(rows) {
  return rows.map(row => ({
    date: row.segments?.date || "", campaign: row.campaign?.name || "Unnamed campaign", ...(row.campaign?.id ? { campaignId: String(row.campaign.id) } : {}), ...(row.customer?.currencyCode ? { currency: row.customer.currencyCode } : {}), platform: "Google Ads",
    spend: n(row.metrics?.costMicros) / 1_000_000, impressions: n(row.metrics?.impressions), clicks: n(row.metrics?.clicks),
    conversions: n(row.metrics?.conversions), revenue: n(row.metrics?.conversionsValue),
  }));
}

export function normalizeMeta(rows) {
  const purchaseTypes = ["purchase", "omni_purchase", "offsite_conversion.fb_pixel_purchase"];
  const leadTypes = ["lead", "onsite_conversion.lead_grouped", "offsite_conversion.fb_pixel_lead"];
  // A shop campaign has days with a newsletter sign-up and no sale. Counting that day's lead as its conversion would
  // mix two things in one column, so the choice between purchases and leads is made once per campaign.
  const campaignOf = row => row.campaign_id || row.campaign_name;
  const sells = new Set(rows.filter(row => actionValue(row.actions || [], purchaseTypes) != null).map(campaignOf));
  return rows.map(row => {
    const purchases = sells.has(campaignOf(row)) ? actionValue(row.actions || [], purchaseTypes) ?? 0 : null;
    const leads = actionValue(row.actions || [], leadTypes);
    return {
      date: row.date_start || "", campaign: row.campaign_name || "Unnamed campaign", ...(row.campaign_id ? { campaignId: String(row.campaign_id) } : {}), ...(row.account_currency ? { currency: row.account_currency } : {}), platform: "Meta Ads",
      spend: n(row.spend), impressions: n(row.impressions), clicks: n(row.clicks),
      conversions: purchases ?? leads ?? 0, revenue: actionValue(row.action_values || [], purchaseTypes) ?? 0,
    };
  });
}

export function assertDateRange(startDate, endDate) {
  const valid = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  if (!valid(startDate) || !valid(endDate) || startDate > endDate) throw new Error("Choose a valid date range using YYYY-MM-DD");
}

export function createOAuthState(provider, userId, secret, now = Date.now()) {
  const payload = `${provider}:${userId}:${now}:${randomUUID()}`;
  const signature = createHmac("sha256", secret).update(payload).digest("hex");
  return `${Buffer.from(payload).toString("base64url")}.${signature}`;
}

export function verifyOAuthState(state, { provider, userId, secret, now = Date.now(), maxAgeMs = 600_000 }) {
  const [encoded, signature] = String(state || "").split(".");
  if (!encoded || !signature) return false;
  const payload = Buffer.from(encoded, "base64url").toString("utf8");
  const expected = createHmac("sha256", secret).update(payload).digest("hex");
  const left = Buffer.from(signature); const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return false;
  const [stateProvider, stateUserId, createdAt] = payload.split(":");
  const age = now - Number(createdAt);
  return stateProvider === provider && stateUserId === userId && Number.isFinite(age) && age >= 0 && age <= maxAgeMs;
}
