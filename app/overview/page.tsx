import AppHeader from "@/components/app-header";
import OverviewView from "@/components/overview-view";
import { pageMember } from "@/lib/access";
import { loadDiagnosis } from "@/lib/diagnosis";
import { loadOverview } from "@/lib/overview";

export const dynamic = "force-dynamic";

export default async function OverviewPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { role } = await pageMember("viewer");
  const [data, diagnosis] = await Promise.all([loadOverview(await searchParams), loadDiagnosis()]);
  return <main className="container">
    <AppHeader active="overview" role={role} />
    {data.needsSetup
      ? <div className="card empty-state"><h1>Finish setup</h1><p className="muted">Choose this workspace&apos;s currency and time zone, then add ad accounts to sync.</p><a className="button primary" href="/dashboard">Open setup</a></div>
      : <OverviewView data={data} rangeHref={Object.fromEntries([7, 14, 30, 90].map(d => [d, `/overview?days=${d}`]))} findings={diagnosis.needsSetup ? [] : diagnosis.findings} diagnosisHref="/diagnosis" />}
  </main>;
}
