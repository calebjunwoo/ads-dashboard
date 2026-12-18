import type { Metadata } from "next";
import AppHeader from "@/components/app-header";
import PlannerView from "@/components/planner-view";
import { loadPlanner } from "@/lib/planner";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Demo planner · Ads dashboard" };

export default async function DemoPlannerPage() {
  const data = await loadPlanner({ demo: true });
  return <main className="container">
    <AppHeader active="planner" demo />
    <div className="demo-banner" role="note">Sample data. Every number on this page is generated; no ad account is connected.</div>
    {!data.needsSetup && <PlannerView data={data} />}
  </main>;
}
