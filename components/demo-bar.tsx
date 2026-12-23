import { DEMO_BUSINESSES, type DemoBusiness } from "@/lib/demo-core.mjs";

export const demoHref = (path: string, business: DemoBusiness, extra: Record<string, string> = {}) => {
  const query = new URLSearchParams({ ...(business === "store" ? {} : { b: business }), ...extra }).toString();
  return `${path}${query ? `?${query}` : ""}`;
};

/** Says the numbers are invented, and switches between the three sample businesses. */
export default function DemoBar({ business, path }: { business: DemoBusiness; path: string }) {
  const now = DEMO_BUSINESSES[business];
  return <div className="demo-bar" role="note">
    <p><strong>Sample data.</strong> Every number is generated, for {now.about}. No ad account is connected.</p>
    <nav className="seg" aria-label="Sample business"><span className="seg-label">Show as</span>{(Object.keys(DEMO_BUSINESSES) as DemoBusiness[]).map(key =>
      <a key={key} href={demoHref(path, key)} className={key === business ? "active" : ""} aria-current={key === business ? "true" : undefined}>{DEMO_BUSINESSES[key].label}</a>)}</nav>
  </div>;
}
