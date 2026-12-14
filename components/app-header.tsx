export default function AppHeader({ active, demo = false }: { active: "overview" | "connections"; demo?: boolean }) {
  const links = demo ? [] : [["overview", "/overview", "Overview"], ["connections", "/dashboard", "Connections"]] as const;
  return <header className="topbar">
    <a className="brand" href={demo ? "/demo" : "/overview"}><span className="brand-mark">A</span> Ads dashboard</a>
    <nav className="main-nav" aria-label="Main">{links.map(([key, href, label]) => <a key={key} href={href} aria-current={active === key ? "page" : undefined}>{label}</a>)}{demo && <a className="button" href="/">Sign in</a>}</nav>
  </header>;
}
