import { createHmac, timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { ideaIn, ideaInUrl } from "./idea.js";
import type { TrackingEvent } from "./schema.js";

type Verified = { ok: true } | { ok: false; reason: string };
type ConsentValue = "granted" | "denied";
export type ShopOptions = {
  /**
   * Ad consent for orders whose storefront did not record a choice. Keep "denied" unless the
   * merchant has a legal basis to send without one where it sells.
   */
  defaultConsent: ConsentValue;
};
export type ShopResult = { ok: true; event: TrackingEvent } | { ok: false; reason: string };

/** Shopify and WooCommerce both sign webhooks with base64 HMAC-SHA256 of the raw body. */
function verifyBase64Hmac(secret: string, body: string, signature: string): Verified {
  if (!secret) return { ok: false, reason: "no secret set" };
  if (!signature) return { ok: false, reason: "missing signature" };
  const expected = Buffer.from(createHmac("sha256", secret).update(body).digest("base64"));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given)
    ? { ok: true }
    : { ok: false, reason: "bad signature" };
}

/** X-Shopify-Hmac-Sha256, signed with the app's client secret. */
export const verifyShopify = verifyBase64Hmac;
/** X-WC-Webhook-Signature, signed with the secret set on the webhook. */
export const verifyWoo = verifyBase64Hmac;

type Attr = { name?: unknown; key?: unknown; value?: unknown };
function attributes(list: unknown): Map<string, string> {
  const map = new Map<string, string>();
  if (!Array.isArray(list)) return map;
  for (const a of list as Attr[]) {
    const k = a?.name ?? a?.key;
    if (typeof k === "string" && (typeof a.value === "string" || typeof a.value === "number")) {
      map.set(k, String(a.value));
    }
  }
  return map;
}

function consentFrom(attrs: Map<string, string>, fallback: ConsentValue) {
  const pick = (key: string): ConsentValue => {
    const v = attrs.get(key);
    return v === "granted" || v === "denied" ? v : fallback;
  };
  return { ad_storage: pick("_ad_storage"), ad_user_data: pick("_ad_user_data") };
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() !== ""
    ? v
    : typeof v === "number"
      ? String(v)
      : undefined;
}

function money(v: unknown): number | undefined {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : Number.NaN;
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function clickIds(landing: string | undefined, eventMs: number) {
  if (!landing) return {};
  let params: URLSearchParams;
  try {
    params = new URL(landing, "https://shop.invalid").searchParams;
  } catch {
    return {};
  }
  const gclid = params.get("gclid") ?? undefined;
  const fbclid = params.get("fbclid");
  // Meta's fbc format. The click time is not on the order, so the order time stands in for it.
  return { gclid, fbc: fbclid ? `fb.1.${eventMs}.${fbclid}` : undefined };
}

/** The idea the storefront wrote on the order, or the one in the landing page's address. */
function idea(attrs: Map<string, string>, landing: string | undefined): { idea_id?: string } {
  const id = ideaIn(attrs.get("_idea_id")) ?? ideaInUrl(landing);
  return id ? { idea_id: id } : {};
}

function clean<T extends Record<string, unknown>>(obj: T): T {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as T;
}

type Obj = Record<string, unknown>;
function obj(v: unknown): Obj {
  return v !== null && typeof v === "object" ? (v as Obj) : {};
}

/** An orders/paid webhook body. The event_id is the order ID, which the browser pixel must also use. */
export function fromShopifyOrder(input: unknown, opts: ShopOptions): ShopResult {
  const order = obj(input);
  const customer = obj(order.customer);
  const billing = obj(order.billing_address);
  const client = obj(order.client_details);
  if (order.test === true) return { ok: false, reason: "test order" };
  const id = str(order.id);
  if (!id) return { ok: false, reason: "order has no id" };
  const value = money(order.total_price);
  const currency = str(order.currency);
  if (value === undefined || !currency) return { ok: false, reason: "order has no usable total" };
  const eventMs = Date.parse(str(order.processed_at) ?? str(order.created_at) ?? "");
  if (!Number.isFinite(eventMs)) return { ok: false, reason: "order has no time" };
  const attrs = attributes(order.note_attributes);
  const clicks = clickIds(str(order.landing_site), eventMs);
  return {
    ok: true,
    event: {
      schema_version: 1,
      event_id: id,
      event_name: "Purchase",
      event_time: Math.floor(eventMs / 1000),
      source: "server",
      user: clean({
        email: str(order.email) ?? str(customer.email),
        phone: str(order.phone) ?? str(billing.phone) ?? str(customer.phone),
        country: str(billing.country_code)?.toUpperCase(),
        external_id: str(customer.id),
        client_ip: str(order.browser_ip) ?? str(client.browser_ip),
        user_agent: str(client.user_agent),
        gclid: attrs.get("_gclid") ?? clicks.gclid,
        fbp: attrs.get("_fbp"),
        fbc: attrs.get("_fbc") ?? clicks.fbc,
        ga_client_id: attrs.get("_ga_client_id"),
      }),
      consent: consentFrom(attrs, opts.defaultConsent),
      ...idea(attrs, str(order.landing_site)),
      value,
      currency: currency.toUpperCase(),
    },
  };
}

export type ShopRefund = {
  id: string;
  orderId: string;
  atMs: number;
  amount: number;
  currency: string;
};

/** A refunds/create webhook body: the refund transactions that went through, added up. */
export function fromShopifyRefund(
  input: unknown,
): { ok: true; refund: ShopRefund } | { ok: false; reason: string } {
  const refund = obj(input);
  const id = str(refund.id);
  const orderId = str(refund.order_id);
  const atMs = Date.parse(str(refund.created_at) ?? "");
  if (!id || !orderId || !Number.isFinite(atMs)) return { ok: false, reason: "incomplete refund" };
  const done = (Array.isArray(refund.transactions) ? refund.transactions : [])
    .map(obj)
    .filter((t) => t.kind === "refund" && t.status === "success");
  const currency = str(done[0]?.currency)?.toUpperCase();
  const amount = done.reduce((sum, t) => sum + (money(t.amount) ?? 0), 0);
  if (!currency || amount <= 0) return { ok: false, reason: "no money returned" };
  return { ok: true, refund: { id, orderId, atMs, amount, currency } };
}

const WOO_PAID = new Set(["processing", "completed"]);

/** An order.created or order.updated webhook body. Sent once it reaches a paid status. */
export function fromWooOrder(input: unknown, opts: ShopOptions): ShopResult {
  const order = obj(input);
  const billing = obj(order.billing);
  const id = str(order.id);
  if (!id) return { ok: false, reason: "order has no id" };
  const status = str(order.status) ?? "unknown";
  if (!WOO_PAID.has(status)) return { ok: false, reason: `status ${status} is not paid` };
  const value = money(order.total);
  const currency = str(order.currency);
  if (value === undefined || !currency) return { ok: false, reason: "order has no usable total" };
  const gmt = str(order.date_paid_gmt) ?? str(order.date_created_gmt);
  const eventMs = gmt ? Date.parse(gmt.endsWith("Z") ? gmt : `${gmt}Z`) : Number.NaN;
  if (!Number.isFinite(eventMs)) return { ok: false, reason: "order has no time" };
  const attrs = attributes(order.meta_data);
  const customerId = Number(order.customer_id) > 0 ? String(order.customer_id) : undefined;
  return {
    ok: true,
    event: {
      schema_version: 1,
      event_id: id,
      event_name: "Purchase",
      event_time: Math.floor(eventMs / 1000),
      source: "server",
      user: clean({
        email: str(billing.email),
        phone: str(billing.phone),
        country: str(billing.country)?.toUpperCase(),
        external_id: customerId,
        client_ip: str(order.customer_ip_address),
        user_agent: str(order.customer_user_agent),
        gclid: attrs.get("_gclid"),
        fbp: attrs.get("_fbp"),
        fbc: attrs.get("_fbc"),
        ga_client_id: attrs.get("_ga_client_id"),
      }),
      consent: consentFrom(attrs, opts.defaultConsent),
      ...idea(attrs, undefined),
      value,
      currency: currency.toUpperCase(),
    },
  };
}

/**
 * Orders already sent. Shops resend webhooks and WooCommerce fires order.updated many times,
 * sometimes weeks later, so this is kept for good, not for the dedup window.
 */
export class SentOrderStore {
  private readonly db: DatabaseSync;
  constructor(path = ":memory:") {
    this.db = new DatabaseSync(path);
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS sent_orders (shop TEXT, id TEXT, PRIMARY KEY (shop, id))",
    );
  }
  /** True the first time a (shop, order) pair is claimed. */
  claim(shop: "shopify" | "woo", id: string): boolean {
    const r = this.db
      .prepare("INSERT OR IGNORE INTO sent_orders (shop, id) VALUES (?, ?)")
      .run(shop, id);
    return Number(r.changes) === 1;
  }
  release(shop: "shopify" | "woo", id: string): void {
    this.db.prepare("DELETE FROM sent_orders WHERE shop = ? AND id = ?").run(shop, id);
  }
}
