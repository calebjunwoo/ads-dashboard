import AppHeader from "@/components/app-header";
import DiagnosisView from "@/components/diagnosis-view";
import { pageMember } from "@/lib/access";
import { loadDiagnosis } from "@/lib/diagnosis";

export const dynamic = "force-dynamic";

export default async function DiagnosisPage() {
  const { role } = await pageMember("viewer");
  const data = await loadDiagnosis();
  return <main className="container">
    <AppHeader active="diagnosis" role={role} />
    {data.needsSetup ? <div className="card empty-state"><h1>Finish setup</h1><a className="button primary" href="/dashboard">Open setup</a></div> : <DiagnosisView data={data} planHref={(unit, change) => `/planner?${new URLSearchParams({ unit, change: String(Math.round(change * 100)) })}`} />}
  </main>;
}
