import { redirect } from "next/navigation";
import AppHeader from "@/components/app-header";
import PlannerView from "@/components/planner-view";
import { currentUser } from "@/lib/connections";
import { loadPlanner } from "@/lib/planner";

export const dynamic = "force-dynamic";

export default async function PlannerPage() {
  if (!(await currentUser())) redirect("/");
  const data = await loadPlanner();
  return <main className="container">
    <AppHeader active="planner" />
    {data.needsSetup ? <div className="card empty-state"><h1>Finish setup</h1><a className="button primary" href="/dashboard">Open setup</a></div> : <PlannerView data={data} />}
  </main>;
}
