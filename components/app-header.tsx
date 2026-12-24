import { demoHref } from "@/components/demo-bar";
import type { DemoBusiness } from "@/lib/demo-core.mjs";

type Page = "overview" | "diagnosis" | "economics" | "ideas" | "planner" | "connections";
const PAGES: Array<[Page, string, string]> = [["overview", "", "Overview"], ["diagnosis", "/diagnosis", "Diagnosis"], ["economics", "/economics", "Economics"], ["ideas", "/ideas", "Ideas"], ["planner", "/planner", "Planner"]];

export default function AppHeader({ active, demo, role }: { active: Page; demo?: DemoBusiness; role?: "owner" | "editor" | "viewer" }) {
  const links = PAGES.map(([key, path, label]) => [key, demo ? demoHref(`/demo${path}`, demo) : path || "/overview", label] as const);
  return <header className="topbar">
    <a className="brand" href={links[0][1]}>Ads dashboard</a>
    <nav className="main-nav" aria-label="Main">
      {links.map(([key, href, label]) => <a key={key} href={href} aria-current={active === key ? "page" : undefined}>{label}</a>)}
      {!demo && role !== "viewer" && <a href="/dashboard" aria-current={active === "connections" ? "page" : undefined}>Connections</a>}
    </nav>
    {demo && <a className="button signin" href="/">Sign in</a>}
  </header>;
}
