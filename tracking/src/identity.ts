import { createHash } from "node:crypto";

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Lowercase and trim an email. With `gmailDots`, drop dots in Gmail local parts (Google asks for this). */
export function normalizeEmail(raw: string, opts: { gmailDots?: boolean } = {}): string | null {
  const email = raw.normalize("NFKC").trim().toLowerCase();
  if (!EMAIL.test(email)) return null;
  if (!opts.gmailDots) return email;
  const [local, domain] = email.split("@") as [string, string];
  if (domain !== "gmail.com" && domain !== "googlemail.com") return email;
  return `${local.replaceAll(".", "")}@${domain}`;
}

const CALLING_CODES: Record<string, string> = {
  US: "1",
  CA: "1",
  AU: "61",
  NZ: "64",
  KR: "82",
  GB: "44",
  FR: "33",
  JP: "81",
  SG: "65",
};

/**
 * E.164 ("+" and 8 to 15 digits). A number without "+" or "00" needs `defaultCountry`;
 * its leading trunk 0 is dropped. Returns null when the number cannot be placed.
 */
export function normalizePhone(raw: string, defaultCountry?: string): string | null {
  const trimmed = raw.normalize("NFKC").trim();
  let digits = trimmed.replace(/\D/g, "");
  if (trimmed.startsWith("+")) {
    // already international
  } else if (digits.startsWith("00")) {
    digits = digits.slice(2);
  } else {
    const code = defaultCountry ? CALLING_CODES[defaultCountry.toUpperCase()] : undefined;
    if (!code) return null;
    digits = code + digits.replace(/^0+/, "");
  }
  if (digits.length < 8 || digits.length > 15) return null;
  return `+${digits}`;
}
