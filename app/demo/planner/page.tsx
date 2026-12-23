import type { Metadata } from "next";
import AppHeader from "@/components/app-header";
import DemoBar from "@/components/demo-bar";
import PlannerView from "@/components/planner-view";
import { demoFrom } from "@/lib/dataset";
import { loadPlanner, startFrom } from "@/lib/planner";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Demo planner · Ads dashboard" };

export default async function DemoPlannerPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const demo = demoFrom(params.b);
  const start = startFrom(params);
  const data = await loadPlanner({ demo, include: start?.unit });
  return <main className="container">
    <AppHeader active="planner" demo={demo} />
    <DemoBar business={demo} path="/demo/planner" />
    {!data.needsSetup && <PlannerView data={data} start={start} />}
  </main>;
}
