import { redirect } from "next/navigation";
import { currentUser } from "@/lib/connections";
import SignInForm from "./sign-in-form";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  if (await currentUser()) redirect("/overview");
  return <SignInForm />;
}
