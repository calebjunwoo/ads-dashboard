import AppHeader from "@/components/app-header";
import IdeaTools from "@/components/idea-tools";
import IdeasView from "@/components/ideas-view";
import { pageMember } from "@/lib/access";
import { loadIdeas } from "@/lib/ideas";

export const dynamic = "force-dynamic";

export default async function IdeasPage() {
  const { role } = await pageMember("viewer");
  const data = await loadIdeas();
  return <main className="container">
    <AppHeader active="ideas" role={role} />
    <IdeasView data={data} />
    {data.state === "ready" && role !== "viewer" && <IdeaTools names={data.names} owner={role === "owner"} hasPayments={data.hasPayments}
      totals={[...data.checks.ads, ...data.checks.payments].map(c => ({ month: c.month, kind: c.kind, accountId: c.accountId, currency: c.currency, amount: c.theirs }))} />}
  </main>;
}
