// One ID per campaign idea, such as PL014, written into the ad's name and its link. This finds it again.
//
// The rule throughout: an ID that is missing, or two that disagree, means "unknown". Nothing is guessed,
// because a wrong idea in the table is worse than a gap in it.

/** Two to four letters and exactly three digits, on its own between separators. tracking/src/idea.ts and tag.ts use the same rule. */
const IDS = /(?:^|[^A-Za-z0-9])([A-Za-z]{2,4}\d{3})(?![A-Za-z0-9])/g;
/** Link parameters that may carry the ID, strongest first. */
export const LINK_PARAMS = ["idea_id", "utm_campaign", "utm_content"];

const idsIn = text => [...new Set([...String(text ?? "").matchAll(IDS)].map(m => m[1].toUpperCase()))];

/** The one ID in a text; null when there is none, or more than one. */
export function ideaIn(text) {
  const ids = idsIn(text);
  return ids.length === 1 ? ids[0] : null;
}

/** Checks an ID someone typed. */
export function validIdeaId(value) {
  const id = String(value ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2,4}\d{3}$/.test(id)) throw new Error("Use two to four letters and three digits, such as PL014");
  return id;
}

/** IDs carried by a link, a tracking template or bare parameters (`utm_campaign=PL014&…`). The strongest parameter that has any wins. */
function linkIds(text) {
  const s = String(text ?? "");
  const query = s.includes("?") ? s.slice(s.indexOf("?") + 1) : /^[a-z][a-z0-9+.-]*:/i.test(s) ? "" : s;
  const params = new URLSearchParams(query.split("#")[0]);
  for (const name of LINK_PARAMS) {
    const ids = params.getAll(name).flatMap(idsIn);
    if (ids.length) return ids;
  }
  return [];
}

/**
 * Which idea an ad belongs to, and whether its name and its link say the same.
 *
 * `names` go from the most specific to the least (ad, ad set, campaign); the first that holds an ID decides.
 * `links` are every place the platform lets you add parameters, or null when they could not be read.
 *
 *   linked     name and link carry the same ID: spend and customers will meet
 *   name_only  the link has none: spend is counted, its customers arrive as unknown
 *   link_only  the name has none: counted by the link
 *   conflict   two different IDs: unknown until fixed
 *   none       no ID anywhere
 *   unchecked  the name has one and the link could not be read
 */
export function resolveIdea({ names, links }) {
  const named = names.map(idsIn).find(ids => ids.length) ?? [];
  const linked = [...new Set((links ?? []).flatMap(linkIds))];
  const nameId = named.length === 1 ? named[0] : null, linkId = linked.length === 1 ? linked[0] : null;
  const out = (status, ideaId) => ({ ideaId, nameId, linkId, status });
  if (named.length > 1 || linked.length > 1 || (nameId && linkId && nameId !== linkId)) return out("conflict", null);
  if (nameId && linkId) return out("linked", nameId);
  if (nameId) return out(links ? "name_only" : "unchecked", nameId);
  if (linkId) return out("link_only", linkId);
  return out("none", null);
}
