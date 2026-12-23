const currencyNames = new Intl.DisplayNames(["en"], { type: "currency" });

/** Every ISO 4217 currency the runtime knows, with English names. */
export function listCurrencies() {
  return Intl.supportedValuesOf("currency").map(code => ({ code, label: `${code} · ${currencyNames.of(code) ?? code}` }));
}

/** The runtime leaves plain UTC out of its list, though it accepts it everywhere. */
const zones = () => ["UTC", ...Intl.supportedValuesOf("timeZone").filter(z => z !== "UTC")];

/** Every IANA time zone the runtime knows, with its current UTC offset. */
export function listTimeZones(now = new Date()) {
  return zones().map(id => {
    const offset = new Intl.DateTimeFormat("en-US", { timeZone: id, timeZoneName: "shortOffset" })
      .formatToParts(now).find(p => p.type === "timeZoneName")?.value ?? "GMT";
    return { id, label: `${id.replaceAll("_", " ")} (${offset})` };
  });
}

export function validateSettings({ currency, timeZone }) {
  const code = String(currency || "").toUpperCase();
  if (!Intl.supportedValuesOf("currency").includes(code)) throw new Error(`Unknown currency: ${currency}`);
  if (!zones().includes(timeZone)) throw new Error(`Unknown time zone: ${timeZone}`);
  return { currency: code, timeZone };
}
