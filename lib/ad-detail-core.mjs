// Spend by ad, as the platforms' reporting APIs return it, and the idea each ad belongs to.
import { resolveIdea } from "./idea-id-core.mjs";

const n = v => Number(v || 0) || 0;

/** Google fills {_name} in links from custom parameters; the most specific level wins. */
function fillGoogle(text, ...levels) {
  const custom = new Map(levels.flatMap(l => l ?? []).map(p => [p.key, p.value]));
  return String(text ?? "").replace(/\{_([A-Za-z0-9]+)\}/g, (all, key) => custom.get(key) ?? all);
}
const firstOf = (...values) => values.find(v => v) ?? null;

/** Rows FROM ad_group_ad. Search ads have no name of their own, so the ad group's and the campaign's names count too. */
export function normalizeGoogleAds(rows) {
  return rows.map(r => {
    const ad = r.adGroupAd?.ad ?? {}, group = r.adGroup ?? {}, campaign = r.campaign ?? {}, customer = r.customer ?? {};
    const fill = text => fillGoogle(text, campaign.urlCustomParameters, group.urlCustomParameters, ad.urlCustomParameters);
    const links = [
      ...(ad.finalUrls ?? []),
      firstOf(ad.finalUrlSuffix, group.finalUrlSuffix, campaign.finalUrlSuffix, customer.finalUrlSuffix),
      firstOf(ad.trackingUrlTemplate, group.trackingUrlTemplate, campaign.trackingUrlTemplate, customer.trackingUrlTemplate),
    ].filter(Boolean).map(fill);
    return {
      date: r.segments?.date ?? "", kind: "ad", adId: String(ad.id ?? ""), campaignId: String(campaign.id ?? ""), campaignName: campaign.name ?? "",
      name: ad.name || group.name || `Ad ${ad.id}`, spend: n(r.metrics?.costMicros) / 1_000_000,
      ...resolveIdea({ names: [ad.name, group.name, campaign.name], links }),
    };
  });
}

/** Rows FROM asset_group: Performance Max reports no single ads. */
export function normalizeGoogleAssetGroups(rows) {
  return rows.map(r => {
    const group = r.assetGroup ?? {}, campaign = r.campaign ?? {}, customer = r.customer ?? {};
    const links = [
      ...(group.finalUrls ?? []), firstOf(group.finalUrlSuffix, campaign.finalUrlSuffix, customer.finalUrlSuffix),
      firstOf(campaign.trackingUrlTemplate, customer.trackingUrlTemplate),
    ].filter(Boolean).map(t => fillGoogle(t, campaign.urlCustomParameters));
    return {
      date: r.segments?.date ?? "", kind: "asset_group", adId: `ag${group.id}`, campaignId: String(campaign.id ?? ""), campaignName: campaign.name ?? "",
      name: group.name || `Asset group ${group.id}`, spend: n(r.metrics?.costMicros) / 1_000_000,
      ...resolveIdea({ names: [group.name, campaign.name], links }),
    };
  });
}

/**
 * Meta insights rows at level=ad, with the creatives' links by ad ID. An ad whose creative could not be read is
 * absent from `creatives`. {{ad.name}} is filled with today's name; Meta itself keeps the name the ad was first
 * published under, so an ad renamed to add its ID still sends the old name. Only the ID typed into the link is safe.
 */
export function normalizeMetaAds(rows, creatives) {
  return rows.map(r => {
    const c = creatives.get(String(r.ad_id));
    const macros = { "ad.name": r.ad_name, "adset.name": r.adset_name, "campaign.name": r.campaign_name };
    const fill = text => String(text).replace(/\{\{\s*([a-z.]+)\s*\}\}/g, (all, key) => (key in macros ? encodeURIComponent(macros[key] ?? "") : all));
    const story = c?.object_story_spec ?? {};
    const links = c ? [
      c.url_tags, story.link_data?.link, story.template_data?.link, story.video_data?.call_to_action?.value?.link,
      ...(c.asset_feed_spec?.link_urls ?? []).map(l => l.website_url),
    ].filter(Boolean).map(fill) : null;
    return {
      date: r.date_start ?? "", kind: "ad", adId: String(r.ad_id), campaignId: String(r.campaign_id ?? ""), campaignName: r.campaign_name ?? "",
      name: r.ad_name || `Ad ${r.ad_id}`, spend: n(r.spend), ...resolveIdea({ names: [r.ad_name, r.adset_name, r.campaign_name], links }),
    };
  });
}

/** Splits a date range so that one request never asks for more than `days` of single ads. */
export function chunkRange({ startDate, endDate }, days = 30) {
  const at = (d, k) => new Date(Date.parse(`${d}T00:00:00Z`) + k * 86_400_000).toISOString().slice(0, 10);
  const out = [];
  for (let from = startDate; from <= endDate; from = at(from, days)) {
    const to = at(from, days - 1);
    out.push({ startDate: from, endDate: to < endDate ? to : endDate });
  }
  return out;
}
