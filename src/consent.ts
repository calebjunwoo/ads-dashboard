export type Destination = "meta" | "google" | "ga4";
export type Consent = { ad_storage: "granted" | "denied"; ad_user_data: "granted" | "denied" };
export type ConsentDecision = { send: true } | { send: false; reason: string };

/**
 * Ad platforms receive hashed user data, so they need ad_user_data and ad_storage granted.
 * GA4 receives the consent flags with the event and applies them itself.
 */
export function consentDecision(consent: Consent, destination: Destination): ConsentDecision {
  if (destination === "ga4") return { send: true };
  if (consent.ad_user_data !== "granted") return { send: false, reason: "ad_user_data denied" };
  if (consent.ad_storage !== "granted") return { send: false, reason: "ad_storage denied" };
  return { send: true };
}
