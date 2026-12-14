import { describe, expect, it } from "vitest";
import { normalizeEmail, normalizePhone, sha256Hex } from "../src/identity.js";
import { parseEvent } from "../src/schema.js";

describe("identity", () => {
  it("hashes the documented vector", () => {
    expect(sha256Hex("test@example.com")).toBe(
      "973dfe463ec85785f5f95af5ba3906eedb2d931c24e69824a89ea65dba4e813b",
    );
  });

  it("normalizes email case and whitespace", () => {
    expect(normalizeEmail("  Test@Example.COM ")).toBe("test@example.com");
    expect(normalizeEmail("not-an-email")).toBeNull();
  });

  it("removes gmail dots only when asked", () => {
    expect(normalizeEmail("Jane.Doe@gmail.com", { gmailDots: true })).toBe("janedoe@gmail.com");
    expect(normalizeEmail("jane.doe@example.com", { gmailDots: true })).toBe(
      "jane.doe@example.com",
    );
    expect(normalizeEmail("Jane.Doe@gmail.com")).toBe("jane.doe@gmail.com");
  });

  it("formats phones as E.164 using a default country", () => {
    expect(normalizePhone("+1 (650) 555-1234")).toBe("+16505551234");
    expect(normalizePhone("0412 345 678", "AU")).toBe("+61412345678");
    expect(normalizePhone("010-1234-5678", "KR")).toBe("+821012345678");
    expect(normalizePhone("555-1234")).toBeNull();
  });
});

describe("schema", () => {
  const base = {
    schema_version: 1,
    event_id: "evt_1",
    event_name: "Purchase",
    event_time: 1765700000,
    source: "web",
    user: { email: "a@b.com" },
    consent: { ad_storage: "granted", ad_user_data: "granted" },
    value: 49.5,
    currency: "AUD",
  };

  it("accepts a valid purchase", () => {
    expect(parseEvent(base).ok).toBe(true);
  });

  it("rejects a purchase without value and says why", () => {
    const { value: _v, ...rest } = base;
    const result = parseEvent(rest);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/value/);
  });

  it("rejects an unknown schema version", () => {
    const result = parseEvent({ ...base, schema_version: 2 });
    expect(result.ok).toBe(false);
  });

  it("never echoes raw email in the rejection reason", () => {
    const result = parseEvent({ ...base, user: { email: 12345 }, value: undefined });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).not.toMatch(/12345/);
  });
});
