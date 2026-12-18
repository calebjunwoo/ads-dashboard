type Page = "overview" | "diagnosis" | "planner" | "connections";

export default function AppHeader({ active, demo = false }: { active: Page; demo?: boolean }) {
  const links: Array<[Page, string, string]> = demo
    ? [["overview", "/demo", "Overview"], ["diagnosis", "/demo/diagnosis", "Diagnosis"], ["planner", "/demo/planner", "Planner"]]
    : [["overview", "/overview", "Overview"], ["diagnosis", "/diagnosis", "Diagnosis"], ["planner", "/planner", "Planner"], ["connections", "/dashboard", "Connections"]];
  return <header className="topbar">
    <a className="brand" href={demo ? "/demo" : "/overview"}><span className="brand-mark">A</span> Ads dashboard</a>
    <nav className="main-nav" aria-label="Main">{links.map(([key, href, label]) => <a key={key} href={href} aria-current={active === key ? "page" : undefined}>{label}</a>)}{demo && <a className="button" href="/">Sign in</a>}</nav>
  </header>;
}
