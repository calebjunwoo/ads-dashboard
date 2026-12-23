import AppHeader from "@/components/app-header";
import EconomicsView from "@/components/economics-view";
import { pageMember } from "@/lib/access";
import { loadEconomics } from "@/lib/economics";

export const dynamic = "force-dynamic";

export default async function EconomicsPage() {
  const { role } = await pageMember("viewer");
  const data = await loadEconomics();
  return <main className="container">
    <AppHeader active="economics" role={role} />
    {data.needsSetup ? <div className="card empty-state"><h1>Finish setup</h1><a className="button primary" href="/dashboard">Open setup</a></div> : <EconomicsView data={data} />}
  </main>;
}
