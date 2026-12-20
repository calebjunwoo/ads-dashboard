import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { TAG_JS } from "../src/tag.js";
import { setup } from "./helpers.js";

type Posted = { url: string; body: Record<string, any> };

function page(opts: { search?: string; cookie?: string }) {
  const posted: Posted[] = [];
  // Behaves like document.cookie: reading gives "a=1; b=2", writing sets one cookie.
  const jar = new Map<string, string>();
  for (const part of (opts.cookie ?? "").split(/;\s*/).filter(Boolean)) {
    const eq = part.indexOf("=");
    jar.set(part.slice(0, eq), part.slice(eq + 1));
  }
  const doc = {
    get cookie() {
      return [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    },
    set cookie(line: string) {
      const pair = line.split(";")[0]!;
      const eq = pair.indexOf("=");
      jar.set(pair.slice(0, eq), pair.slice(eq + 1));
    },
    currentScript: { src: "https://track.shop.example/tag.js" },
  };
  const win: Record<string, any> = {
    location: {
      search: opts.search ?? "",
      href: `https://shop.example/thanks${opts.search ?? ""}`,
    },
    document: doc,
    fetch: async (url: string, init: { body: string }) => {
      posted.push({ url, body: JSON.parse(init.body) });
      return { ok: true };
    },
    crypto: { randomUUID: () => "uuid-1" },
    Date,
    Math,
    URLSearchParams,
    JSON,
    encodeURIComponent,
    decodeURIComponent,
  };
  win.window = win;
  runInNewContext(TAG_JS, win);
  return { win, doc, posted };
}

const granted = { ad_storage: "granted", ad_user_data: "granted" };

describe("browser tag", () => {
  it("posts a web event to the server it was loaded from and returns the event ID for the pixel", async () => {
    const { win, posted } = page({
      search: "?gclid=CLICK1",
      cookie: "_fbp=fb.1.1.2; _ga=GA1.1.123.456; other=x",
    });
    const id = win.sst.track("Lead", { email: "jane@example.com" }, granted);
    expect(id).toBe("uuid-1");
    await Promise.resolve();
    expect(posted[0]!.url).toBe("https://track.shop.example/events");
    expect(posted[0]!.body).toMatchObject({
      schema_version: 1,
      event_id: "uuid-1",
      event_name: "Lead",
      source: "web",
      page_url: "https://shop.example/thanks?gclid=CLICK1",
      consent: granted,
      user: {
        email: "jane@example.com",
        gclid: "CLICK1",
        fbp: "fb.1.1.2",
        ga_client_id: "123.456",
      },
    });
  });

  it("keeps the click ID in a first-party cookie only with ad_storage granted", () => {
    const yes = page({ search: "?gclid=A&fbclid=B" });
    yes.win.sst.track("Lead", {}, granted);
    expect(yes.doc.cookie).toContain("_sst_gclid=A");
    const no = page({ search: "?gclid=A" });
    no.win.sst.track("Lead", {}, { ad_storage: "denied", ad_user_data: "denied" });
    expect(no.doc.cookie).toBe("");
  });

  it("treats missing consent as denied and lets the caller pass its own event ID and value", async () => {
    const { win, posted } = page({});
    win.sst.track("Purchase", { event_id: "order-9", value: 20, currency: "AUD" });
    await Promise.resolve();
    expect(posted[0]!.body).toMatchObject({
      event_id: "order-9",
      value: 20,
      currency: "AUD",
      consent: { ad_storage: "denied", ad_user_data: "denied" },
    });
  });

  it("is served by the app with a JavaScript content type", async () => {
    const { app } = setup();
    const res = await app.request("/tag.js");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/javascript/);
    expect(await res.text()).toBe(TAG_JS);
  });
});
