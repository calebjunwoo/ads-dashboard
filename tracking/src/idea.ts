/**
 * The campaign idea's ID, such as PL014: two to four letters and three digits, on its own between
 * separators. The dashboard's lib/idea-id-core.mjs and tag.ts follow the same rule. Two different
 * IDs in one text count as none.
 */
const IDS = /(?:^|[^A-Za-z0-9])([A-Za-z]{2,4}\d{3})(?![A-Za-z0-9])/g;

export function ideaIn(text: unknown): string | undefined {
  if (typeof text !== "string") return undefined;
  const ids = new Set([...text.matchAll(IDS)].map((m) => (m[1] as string).toUpperCase()));
  return ids.size === 1 ? [...ids][0] : undefined;
}

/** From a landing page address: the first of these parameters that is an ID. */
export function ideaInUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  let params: URLSearchParams;
  try {
    params = new URL(url, "https://shop.invalid").searchParams;
  } catch {
    return undefined;
  }
  for (const name of ["idea_id", "utm_campaign", "utm_content"]) {
    const value = params.get(name);
    if (value && /(?:^|[^A-Za-z0-9])[A-Za-z]{2,4}\d{3}(?![A-Za-z0-9])/.test(value))
      return ideaIn(value);
  }
  return undefined;
}
