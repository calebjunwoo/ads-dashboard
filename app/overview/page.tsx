import { redirect } from "next/navigation";
import AppHeader from "@/components/app-header";
import OverviewView from "@/components/overview-view";
import { currentUser } from "@/lib/connections";
import { loadDiagnosis } from "@/lib/diagnosis";
import { loadOverview } from "@/lib/overview";

export const dynamic = "force-dynamic";

export default async function OverviewPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (!(await currentUser())) redirect("/");
  const [data, diagnosis] = await Promise.all([loadOverview(await searchParams), loadDiagnosis()]);
  return <main className="container">
    <AppHeader active="overview" />
    {data.needsSetup
      ? <div className="card empty-state"><h1>Finish setup</h1><p className="muted">Choose this workspace&apos;s currency and time zone, then add ad accounts to sync.</p><a className="button primary" href="/dashboard">Open setup</a></div>
      : <OverviewView data={data} basePath="/overview" findings={diagnosis.needsSetup ? [] : diagnosis.findings} diagnosisHref="/diagnosis" />}
  </main>;
}
