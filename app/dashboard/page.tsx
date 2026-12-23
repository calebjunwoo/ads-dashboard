import { pageMember } from "@/lib/access";
import DashboardClient from "@/app/dashboard/dashboard-client";
import SetupPanel from "@/components/setup-panel";
import EconomicsPanel from "@/components/economics-panel";
import SourcesPanel from "@/components/sources-panel";
import MembersPanel from "@/components/members-panel";
import ReportPanel from "@/components/report-panel";
import TrackingPanel from "@/components/tracking-panel";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const { user, role } = await pageMember("editor");
  return <DashboardClient name={user.name} email={user.email} setup={<><SetupPanel canEditSettings={role === "owner"} /><EconomicsPanel canEdit={role === "owner"} /><SourcesPanel /><ReportPanel canEdit={role === "owner"} /><TrackingPanel canReplay />{role === "owner" && <MembersPanel selfId={user.id} />}</>} />;
}
