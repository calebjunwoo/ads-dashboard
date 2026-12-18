import { denied, requireMember } from "@/lib/access";
import { NextRequest, NextResponse } from "next/server";
import { getConnection, storeConnection } from "@/lib/connections";
import { pool } from "@/lib/db";
import { checkShopDomain, describeShop, listGa4Properties } from "@/lib/store-sources";

export const runtime = "nodejs";

/** GA4 and Shopify: what is connected, what can be added, and what is in the daily sync. */
export async function GET() {
  const member = await requireMember("editor");
  if (denied(member)) return member;
  const { user } = member;
  const [ga4, shopify, sources] = await Promise.all([
    getConnection(user.id, "ga4"), getConnection<{ shop: string }>(user.id, "shopify"),
    pool.query("SELECT kind, source_id, name, enabled FROM data_sources WHERE user_id = $1 ORDER BY kind, name", [user.id]),
  ]);
  let properties: Array<{ id: string; name: string }> = [];
  let ga4Error: string | undefined;
  if (ga4) {
    try { properties = await listGa4Properties(user.id); } catch (error) { ga4Error = error instanceof Error ? error.message : "Could not list GA4 properties"; }
  }
  return NextResponse.json({
    ga4: { connected: Boolean(ga4), properties, error: ga4Error },
    shopify: { connected: Boolean(shopify), shop: shopify?.credentials.shop ?? null },
    sources: sources.rows,
  });
}

export async function POST(request: NextRequest) {
  const member = await requireMember("editor");
  if (denied(member)) return member;
  const { user } = member;
  try {
    const body = await request.json();
    if (body.kind === "ga4") {
      const propertyId = String(body.propertyId || "");
      const match = (await listGa4Properties(user.id)).find(p => p.id === propertyId);
      if (!match) throw new Error("That GA4 property is not visible to your Google connection");
      await pool.query(
        `INSERT INTO data_sources (kind, source_id, user_id, name) VALUES ('ga4', $1, $2, $3)
         ON CONFLICT (kind, source_id) DO UPDATE SET enabled = true WHERE data_sources.user_id = EXCLUDED.user_id`,
        [propertyId, user.id, match.name.slice(0, 200)],
      );
      return NextResponse.json({ ok: true });
    }
    if (body.kind === "shopify") {
      const shop = checkShopDomain(String(body.shop || ""));
      const accessToken = String(body.accessToken || "").trim();
      if (!/^shpat_[a-f0-9]{20,}$/i.test(accessToken)) throw new Error("Paste the Admin API access token from the store's custom app (it starts with shpat_)");
      const info = await describeShop({ shop, accessToken });
      await storeConnection(user.id, "shopify", { shop, accessToken });
      await pool.query(
        `INSERT INTO data_sources (kind, source_id, user_id, name) VALUES ('shopify', $1, $2, $3)
         ON CONFLICT (kind, source_id) DO UPDATE SET enabled = true, name = EXCLUDED.name WHERE data_sources.user_id = EXCLUDED.user_id`,
        [shop, user.id, `${info.name} (${info.currencyCode})`.slice(0, 200)],
      );
      return NextResponse.json({ ok: true, shop: info });
    }
    throw new Error("Choose GA4 or Shopify");
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to add source" }, { status: 400 });
  }
}
