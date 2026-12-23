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
    <p className="demo-banner" role="note"><strong>Sample data.</strong> Every number here is generated; no ad account is connected. The sample has a monthly budget of A$32,000.</p>
    {!data.needsSetup && <DiagnosisView data={data} />}
  </main>;
}
