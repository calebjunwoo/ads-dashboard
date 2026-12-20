import type { Destination } from "./consent.js";
import { normalizeEmail, normalizePhone, sha256Hex } from "./identity.js";
import type { TrackingEvent } from "./schema.js";

export type DestinationConfig = {
  metaPixelId: string;
  metaApiVersion: string;
  metaTestEventCode?: string;
  googleCustomerId: string;
  googleConversionAction: string;
  googleApiVersion?: string;
  ga4MeasurementId: string;
  defaultCountry?: string;
  /** Destinations to send to. Missing means all three. */
  enabled?: Destination[];
  /** Test mode: Google checks the upload without recording it. */
  googleValidateOnly?: boolean;
  /** Test mode: GA4's validation endpoint, which records nothing. */
  ga4Debug?: boolean;
};

/** A request ready to send, minus credentials, which the transport adds. */
export type BuiltRequest = { ok: true; url: string; body: unknown } | { ok: false; reason: string };

function country(event: TrackingEvent, config: DestinationConfig): string | undefined {
  return event.user.country ?? config.defaultCountry;
}

function phone(event: TrackingEvent, config: DestinationConfig): string | null {
  return event.user.phone ? normalizePhone(event.user.phone, country(event, config)) : null;
}

const META_ACTION_SOURCE = { web: "website", server: "website", crm: "system_generated" } as const;

export function buildMetaCapi(event: TrackingEvent, config: DestinationConfig): BuiltRequest {
  const email = event.user.email ? normalizeEmail(event.user.email) : null;
  const e164 = phone(event, config);
  const c = country(event, config);
  const userData: Record<string, unknown> = {};
  if (email) userData.em = [sha256Hex(email)];
  if (e164) userData.ph = [sha256Hex(e164.slice(1))]; // Meta wants digits only
  if (c) userData.country = [sha256Hex(c.toLowerCase())];
  if (event.user.external_id) userData.external_id = [sha256Hex(event.user.external_id.trim())];
  if (event.user.client_ip) userData.client_ip_address = event.user.client_ip;
  if (event.user.user_agent) userData.client_user_agent = event.user.user_agent;
  if (event.user.fbp) userData.fbp = event.user.fbp;
  if (event.user.fbc) userData.fbc = event.user.fbc;

  const data: Record<string, unknown> = {
    event_name: event.event_name,
    event_time: event.event_time,
    event_id: event.event_id,
    action_source: META_ACTION_SOURCE[event.source],
    user_data: userData,
  };
  if (event.page_url) data.event_source_url = event.page_url;
  if (event.value !== undefined)
    data.custom_data = { value: event.value, currency: event.currency };

  const body: Record<string, unknown> = { data: [data] };
  if (config.metaTestEventCode) body.test_event_code = config.metaTestEventCode;
  return {
    ok: true,
    url: `https://graph.facebook.com/${config.metaApiVersion}/${config.metaPixelId}/events`,
    body,
  };
}

function googleDateTime(epochSeconds: number): string {
  const iso = new Date(epochSeconds * 1000).toISOString(); // 2025-12-14T08:13:20.000Z
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)}+00:00`;
}

export function buildGoogleEnhanced(event: TrackingEvent, config: DestinationConfig): BuiltRequest {
  const email = event.user.email ? normalizeEmail(event.user.email, { gmailDots: true }) : null;
  const e164 = phone(event, config);
  const identifiers: Record<string, string>[] = [];
  if (email) identifiers.push({ hashedEmail: sha256Hex(email) });
  if (e164) identifiers.push({ hashedPhoneNumber: sha256Hex(e164) });
  if (!event.user.gclid && identifiers.length === 0) {
    return { ok: false, reason: "no gclid or user identifiers" };
  }
  const conversion: Record<string, unknown> = {
    conversionAction: config.googleConversionAction,
    conversionDateTime: googleDateTime(event.event_time),
    orderId: event.event_id,
    userIdentifiers: identifiers,
    consent: { adUserData: event.consent.ad_user_data === "granted" ? "GRANTED" : "DENIED" },
  };
  if (event.user.gclid) conversion.gclid = event.user.gclid;
  if (event.value !== undefined) {
    conversion.conversionValue = event.value;
    conversion.currencyCode = event.currency;
  }
  const version = config.googleApiVersion ?? "v21";
  return {
    ok: true,
    url: `https://googleads.googleapis.com/${version}/customers/${config.googleCustomerId}:uploadClickConversions`,
    body: config.googleValidateOnly
      ? { conversions: [conversion], partialFailure: true, validateOnly: true }
      : { conversions: [conversion], partialFailure: true },
  };
}

const GA4_NAMES = {
  Purchase: "purchase",
  Lead: "generate_lead",
  CompleteRegistration: "sign_up",
} as const;

export function buildGa4(event: TrackingEvent, config: DestinationConfig): BuiltRequest {
  if (!event.user.ga_client_id) return { ok: false, reason: "no GA4 client id" };
  const params: Record<string, unknown> = {};
  if (event.value !== undefined) {
    params.currency = event.currency;
    params.value = event.value;
  }
  params.transaction_id = event.event_id;
  const flag = (v: string) => (v === "granted" ? "GRANTED" : "DENIED");
  return {
    ok: true,
    url: `https://www.google-analytics.com/${config.ga4Debug ? "debug/mp" : "mp"}/collect?measurement_id=${config.ga4MeasurementId}`,
    body: {
      client_id: event.user.ga_client_id,
      timestamp_micros: event.event_time * 1_000_000,
      consent: {
        ad_user_data: flag(event.consent.ad_user_data),
        ad_personalization: flag(event.consent.ad_storage),
      },
      events: [{ name: GA4_NAMES[event.event_name], params }],
    },
  };
}
