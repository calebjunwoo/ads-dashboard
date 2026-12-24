import { z } from "zod";
import { normalizeEmail, normalizePhone, sha256Hex } from "./identity.js";
import type { TrackingEvent } from "./schema.js";

/**
 * Messages in the Segment format (track, page, identify), cleaned and flattened into one
 * warehouse row each. Whatever the page sends, raw emails, phones, IP addresses and full
 * user agents do not get past this file.
 */

const MAX_MESSAGE_BYTES = 32 * 1024;
const Id = z.string().min(1).max(256);
const Bag = z.record(z.string(), z.unknown());

const MessageSchema = z.object({
  type: z.enum(["track", "page", "identify"]),
  messageId: Id,
  anonymousId: Id.nullish(),
  userId: Id.nullish(),
  event: z.string().min(1).max(200).nullish(),
  name: z.string().max(200).nullish(),
  properties: Bag.nullish(),
  traits: Bag.nullish(),
  context: Bag.nullish(),
  timestamp: z.string().nullish(),
  originalTimestamp: z.string().nullish(),
  sentAt: z.string().nullish(),
});
type Message = z.infer<typeof MessageSchema>;

export type Device = "desktop" | "mobile" | "tablet" | "bot" | "unknown";

export type Row = {
  message_id: string;
  type: "track" | "page" | "identify";
  event: string;
  user_id: string | null;
  anonymous_id: string | null;
  occurred_at: string;
  received_at: string;
  source: string;
  country: string | null;
  device: Device;
  ad_consent: boolean | null;
  context: Record<string, unknown>;
  properties: Record<string, unknown>;
  traits: Record<string, unknown>;
};

export type CollectMeta = {
  source: string;
  receivedAt: number;
  userAgent?: string;
  country?: string;
  defaultCountry?: string;
};

export type Collected =
  { ok: true; row: Row; conversion: TrackingEvent | null } | { ok: false; reason: string };

export function deviceFrom(ua: string | undefined): Device {
  if (!ua) return "unknown";
  if (/bot|crawl|spider|slurp|headless|lighthouse|facebookexternalhit|curl\/|wget/i.test(ua))
    return "bot";
  if (/ipad|tablet|android(?!.*mobile)/i.test(ua)) return "tablet";
  if (/mobi|iphone|android/i.test(ua)) return "mobile";
  return "desktop";
}

const EMAIL_ANYWHERE = /[^\s@"'<>=&?/]+(?:@|%40)[^\s@"'<>=&?/]+\.[a-z]{2,}/gi;

/**
 * Postgres cannot store NUL or half a surrogate pair in JSON, so one bad string would fail a
 * whole batch. Anything shaped like an email is masked wherever it turns up.
 */
function cleanText(value: string): string {
  return value.replaceAll("\u0000", "").toWellFormed().replace(EMAIL_ANYWHERE, "[email]");
}

const EMAIL_KEYS = new Set(["email", "emailaddress", "useremail", "customeremail"]);
const PHONE_KEYS = new Set(["phone", "phonenumber", "mobile", "tel", "telephone"]);
const DROP_KEYS = new Set([
  "ip",
  "ipaddress",
  "useragent",
  "useragentdata",
  "password",
  "firstname",
  "lastname",
  "fullname",
  "address",
  "birthday",
]);

/** Hash emails and phones under their usual names, drop other personal fields, clean the strings. */
function scrub(value: unknown, country: string | undefined, depth = 0): unknown {
  if (typeof value === "string") return cleanText(value);
  if (value === null || typeof value !== "object") return value;
  if (depth > 8) return null;
  if (Array.isArray(value)) return value.map((v) => scrub(v, country, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [rawKey, v] of Object.entries(value)) {
    const key = cleanText(rawKey);
    const plain = key.toLowerCase().replace(/[^a-z]/g, "");
    if (DROP_KEYS.has(plain)) continue;
    if (EMAIL_KEYS.has(plain)) {
      const email = typeof v === "string" ? normalizeEmail(v) : null;
      if (email) out.email_sha256 = sha256Hex(email);
    } else if (PHONE_KEYS.has(plain)) {
      const phone = typeof v === "string" ? normalizePhone(v, country) : null;
      if (phone) out.phone_sha256 = sha256Hex(phone);
    } else {
      out[key] = scrub(v, country, depth + 1);
    }
  }
  return out;
}

/** IDs should not be emails, but some sites use them. Those are hashed so they still join up. */
function cleanId(id: string): string {
  const email = normalizeEmail(id);
  return email ? sha256Hex(email) : cleanText(id);
}

const KEEP_PARAMS = /^(utm_[a-z_]+|ref|source)$/;
const CLICK_IDS = new Set([
  "gclid",
  "gbraid",
  "wbraid",
  "fbclid",
  "msclkid",
  "ttclid",
  "li_fat_id",
]);

/**
 * Keep campaign parameters and drop the rest of the query string, which is where search terms,
 * tokens and emails leak. Click IDs identify a person, so they stay only with ad consent;
 * without it, `clickId` still says which kind was there.
 */
export function cleanUrl(
  raw: unknown,
  adConsent: boolean,
): { url: string; clickId?: string } | null {
  if (typeof raw !== "string") return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const kept = new URLSearchParams();
  let clickId: string | undefined;
  for (const [k, v] of url.searchParams) {
    const key = k.toLowerCase();
    if (CLICK_IDS.has(key)) {
      clickId = key;
      if (adConsent) kept.set(key, v);
    } else if (KEEP_PARAMS.test(key)) {
      kept.set(key, cleanText(v));
    }
  }
  const query = kept.toString();
  return { url: `${url.origin}${cleanText(url.pathname)}${query ? `?${query}` : ""}`, clickId };
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** Segment's consent field. Null means the message says nothing about it. */
function adConsent(context: Record<string, unknown>): boolean | null {
  const choices = record(record(context.consent).categoryPreferences);
  const key = Object.keys(choices).find((k) => /^(advertising|marketing|ads)$/i.test(k));
  return key === undefined ? null : choices[key] === true;
}

/** Device clocks are wrong. The gap between sentAt and arrival is the error, as Segment corrects it. */
function occurredAt(m: Message, receivedAt: number): number {
  const said = Date.parse(m.originalTimestamp ?? m.timestamp ?? "");
  if (Number.isNaN(said)) return receivedAt;
  const sent = Date.parse(m.sentAt ?? "");
  const at = Number.isNaN(sent) ? said : said + (receivedAt - sent);
  return Math.min(at, receivedAt);
}

const CONVERSIONS: Record<string, TrackingEvent["event_name"]> = {
  "order completed": "Purchase",
  "signed up": "CompleteRegistration",
  lead: "Lead",
  "lead generated": "Lead",
};

function amount(value: unknown): number | undefined {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : undefined;
}

/** The ad-platform event for a recognised conversion. Personal data goes from here to hashing only. */
function toConversion(m: Message, at: number, granted: boolean): TrackingEvent | null {
  const name = CONVERSIONS[(m.event ?? "").toLowerCase()];
  if (m.type !== "track" || !name) return null;
  const props = record(m.properties);
  const context = record(m.context);
  const traits = { ...record(context.traits), ...record(m.traits) };
  const value = amount(props.total) ?? amount(props.revenue) ?? amount(props.value);
  const currency = text(props.currency)?.toUpperCase();
  const priced = value !== undefined && currency?.length === 3;
  if (name === "Purchase" && !priced) return null;
  const order = props.order_id;
  const orderId = typeof order === "string" || typeof order === "number" ? String(order) : "";
  const flag = granted ? "granted" : "denied";
  const event: TrackingEvent = {
    schema_version: 1,
    event_id: (orderId || m.messageId).slice(0, 128),
    event_name: name,
    event_time: Math.floor(at / 1000),
    source: "web",
    user: {},
    consent: { ad_storage: flag, ad_user_data: flag },
  };
  if (priced) {
    event.value = value;
    event.currency = currency;
  }
  const email = text(traits.email) ?? text(props.email);
  const phone = text(traits.phone) ?? text(props.phone);
  if (email) event.user.email = email;
  if (phone) event.user.phone = phone;
  if (m.userId) event.user.external_id = m.userId;
  const page = cleanUrl(record(context.page).url, granted);
  if (page) {
    event.page_url = page.url;
    const params = new URL(page.url).searchParams;
    const gclid = params.get("gclid");
    const fbclid = params.get("fbclid");
    if (gclid) event.user.gclid = gclid;
    if (fbclid) event.user.fbc = `fb.1.${at}.${fbclid}`;
  }
  return event;
}

export function collect(input: unknown, meta: CollectMeta): Collected {
  const parsed = MessageSchema.safeParse(input);
  if (!parsed.success) {
    // Field names and rules only, never the values sent.
    const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.code}`);
    return { ok: false, reason: issues.join("; ") };
  }
  const m = parsed.data;
  if (Buffer.byteLength(JSON.stringify(input)) > MAX_MESSAGE_BYTES)
    return { ok: false, reason: "message is over 32 KB" };
  if (!m.userId && !m.anonymousId)
    return { ok: false, reason: "userId: one of userId and anonymousId is needed" };
  if (m.type === "track" && !m.event) return { ok: false, reason: "event: needed for track" };

  const rawContext = record(m.context);
  const consent = adConsent(rawContext);
  const granted = consent === true;
  const country = /^[A-Z]{2}$/.test(meta.country ?? "") ? (meta.country as string) : null;
  const phoneCountry = country ?? meta.defaultCountry;
  const at = occurredAt(m, meta.receivedAt);

  const properties = record(scrub(m.properties ?? {}, phoneCountry));
  const context = record(scrub(rawContext, phoneCountry));
  // Page addresses arrive in both places; only the cleaned URL is kept, under context.page.
  const rawPage = record(rawContext.page);
  const rawProps = record(m.properties);
  const url = cleanUrl(rawPage.url ?? rawProps.url, granted);
  const referrer = cleanUrl(rawPage.referrer ?? rawProps.referrer, false);
  for (const key of ["url", "search", "referrer"]) delete properties[key];
  const title = text(rawPage.title);
  context.page = {
    ...(url && { url: url.url, path: new URL(url.url).pathname }),
    ...(url?.clickId && { click_id: url.clickId }),
    ...(referrer && { referrer: referrer.url }),
    ...(title && { title: cleanText(title) }),
  };

  return {
    ok: true,
    row: {
      message_id: cleanText(m.messageId),
      type: m.type,
      event: cleanText(m.type === "track" ? (m.event as string) : m.type),
      user_id: m.userId ? cleanId(m.userId) : null,
      anonymous_id: m.anonymousId ? cleanId(m.anonymousId) : null,
      occurred_at: new Date(at).toISOString(),
      received_at: new Date(meta.receivedAt).toISOString(),
      source: meta.source,
      country,
      device: deviceFrom(text(rawContext.userAgent) ?? meta.userAgent),
      ad_consent: consent,
      context,
      properties,
      traits: record(scrub(m.traits ?? {}, phoneCountry)),
    },
    conversion: toConversion(m, at, granted),
  };
}
