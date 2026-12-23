import type { Metadata } from "next";
import AppHeader from "@/components/app-header";
import DemoBar, { demoHref } from "@/components/demo-bar";
import OverviewView from "@/components/overview-view";
import { demoFrom } from "@/lib/dataset";
import { loadDiagnosis } from "@/lib/diagnosis";
import { loadOverview } from "@/lib/overview";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Demo · Ads dashboard" };

/** The overview on generated sample data. No sign-in, no database, no real accounts. */
export default async function DemoPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const demo = demoFrom(params.b);
  const [data, diagnosis] = await Promise.all([loadOverview(params, { demo }), loadDiagnosis({ demo })]);
  return <main className="container">
    <AppHeader active="overview" demo={demo} />
    <DemoBar business={demo} path="/demo" />
    {!data.needsSetup && <OverviewView data={data} rangeHref={Object.fromEntries([7, 14, 30, 90].map(d => [d, demoHref("/demo", demo, { days: String(d) })]))} findings={diagnosis.needsSetup ? [] : diagnosis.findings} diagnosisHref={demoHref("/demo/diagnosis", demo)} />}
  </main>;
}
