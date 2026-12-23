import type { Metadata } from "next";
import AppHeader from "@/components/app-header";
import OverviewView from "@/components/overview-view";
import { loadDiagnosis } from "@/lib/diagnosis";
import { loadOverview } from "@/lib/overview";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Demo · Ads dashboard" };

/** The overview on generated sample data. No sign-in, no database, no real accounts. */
export default async function DemoPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const [data, diagnosis] = await Promise.all([loadOverview(await searchParams, { demo: true }), loadDiagnosis({ demo: true })]);
  return <main className="container">
    <AppHeader active="overview" demo />
    <p className="demo-banner" role="note"><strong>Sample data.</strong> Every number here is generated; no ad account is connected.</p>
    {!data.needsSetup && <OverviewView data={data} basePath="/demo" findings={diagnosis.needsSetup ? [] : diagnosis.findings} diagnosisHref="/demo/diagnosis" />}
  </main>;
}
