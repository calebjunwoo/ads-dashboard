import AppHeader from "@/components/app-header";
import PlannerView from "@/components/planner-view";
import { pageMember } from "@/lib/access";
import { loadPlanner, startFrom } from "@/lib/planner";

export const dynamic = "force-dynamic";

export default async function PlannerPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { role } = await pageMember("viewer");
  const start = startFrom(await searchParams);
  const data = await loadPlanner({ include: start?.unit });
  return <main className="container">
    <AppHeader active="planner" role={role} />
    {data.needsSetup ? <div className="card empty-state"><h1>Finish setup</h1><a className="button primary" href="/dashboard">Open setup</a></div> : <PlannerView data={data} start={start} canEdit={role !== "viewer"} />}
  </main>;
}
