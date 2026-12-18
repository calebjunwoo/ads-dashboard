import type { Metadata } from "next";
import AppHeader from "@/components/app-header";
import DiagnosisView from "@/components/diagnosis-view";
import { loadDiagnosis } from "@/lib/diagnosis";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Demo diagnosis · Ads dashboard" };

export default async function DemoDiagnosisPage() {
  const data = await loadDiagnosis({ demo: true });
  return <main className="container">
    <AppHeader active="diagnosis" demo />
    <div className="demo-banner" role="note">Sample data. Every number on this page is generated; no ad account is connected. The sample has a monthly budget of A$32,000.</div>
    {!data.needsSetup && <DiagnosisView data={data} />}
  </main>;
}
