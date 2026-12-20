import { redirect } from "next/navigation";
import { currentUser } from "@/lib/connections";
import SignInForm from "./sign-in-form";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  // A public demo install has no database or sign-in, only the sample-data pages.
  if (process.env.DEMO_ONLY === "1") redirect("/demo");
  if (await currentUser()) redirect("/overview");
  return <SignInForm />;
}
