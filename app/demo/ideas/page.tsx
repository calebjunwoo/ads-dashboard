import type { Metadata } from "next";
import AppHeader from "@/components/app-header";
import DemoBar from "@/components/demo-bar";
import IdeasView from "@/components/ideas-view";
import { demoFrom } from "@/lib/dataset";
import { loadIdeas } from "@/lib/ideas";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Demo ideas · Ads dashboard" };

export default async function DemoIdeasPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const demo = demoFrom((await searchParams).b);
  const data = await loadIdeas({ demo });
  return <main className="container">
    <AppHeader active="ideas" demo={demo} />
    <DemoBar business={demo} path="/demo/ideas" />
    <IdeasView data={data} />
  </main>;
}
