type Page = "overview" | "diagnosis" | "connections";

export default function AppHeader({ active, demo = false }: { active: Page; demo?: boolean }) {
  const links: Array<[Page, string, string]> = demo
    ? [["overview", "/demo", "Overview"], ["diagnosis", "/demo/diagnosis", "Diagnosis"]]
    : [["overview", "/overview", "Overview"], ["diagnosis", "/diagnosis", "Diagnosis"], ["connections", "/dashboard", "Connections"]];
  return <header className="topbar">
    <a className="brand" href={demo ? "/demo" : "/overview"}><span className="brand-mark">A</span> Ads dashboard</a>
    <nav className="main-nav" aria-label="Main">{links.map(([key, href, label]) => <a key={key} href={href} aria-current={active === key ? "page" : undefined}>{label}</a>)}{demo && <a className="button" href="/">Sign in</a>}</nav>
  </header>;
}
