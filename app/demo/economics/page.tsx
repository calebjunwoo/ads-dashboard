import type { Metadata } from "next";
import AppHeader from "@/components/app-header";
import DemoBar from "@/components/demo-bar";
import EconomicsView from "@/components/economics-view";
import { demoFrom } from "@/lib/dataset";
import { loadEconomics } from "@/lib/economics";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Demo economics · Ads dashboard" };

export default async function DemoEconomicsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const demo = demoFrom((await searchParams).b);
  const data = await loadEconomics({ demo });
  return <main className="container">
    <AppHeader active="economics" demo={demo} />
    <DemoBar business={demo} path="/demo/economics" />
    {!data.needsSetup && <EconomicsView data={data} />}
  </main>;
}
