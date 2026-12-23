import type { Metadata } from "next";
import AppHeader from "@/components/app-header";
import DemoBar, { demoHref } from "@/components/demo-bar";
import DiagnosisView from "@/components/diagnosis-view";
import { demoFrom } from "@/lib/dataset";
import { loadDiagnosis } from "@/lib/diagnosis";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Demo diagnosis · Ads dashboard" };

export default async function DemoDiagnosisPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const demo = demoFrom((await searchParams).b);
  const data = await loadDiagnosis({ demo });
  return <main className="container">
    <AppHeader active="diagnosis" demo={demo} />
    <DemoBar business={demo} path="/demo/diagnosis" />
    {!data.needsSetup && <DiagnosisView data={data} planHref={(unit, change) => demoHref("/demo/planner", demo, { unit, change: String(Math.round(change * 100)) })} />}
  </main>;
}
