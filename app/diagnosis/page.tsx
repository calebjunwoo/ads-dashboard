import { redirect } from "next/navigation";
import AppHeader from "@/components/app-header";
import DiagnosisView from "@/components/diagnosis-view";
import { currentUser } from "@/lib/connections";
import { loadDiagnosis } from "@/lib/diagnosis";

export const dynamic = "force-dynamic";

export default async function DiagnosisPage() {
  if (!(await currentUser())) redirect("/");
  const data = await loadDiagnosis();
  return <main className="container">
    <AppHeader active="diagnosis" />
    {data.needsSetup ? <div className="card empty-state"><h1>Finish setup</h1><a className="button primary" href="/dashboard">Open setup</a></div> : <DiagnosisView data={data} />}
  </main>;
}
