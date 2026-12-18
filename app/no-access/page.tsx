import { redirect } from "next/navigation";
import { currentUser } from "@/lib/connections";
import SignOutButton from "@/components/sign-out-button";

export const dynamic = "force-dynamic";

export default async function NoAccessPage() {
  const user = await currentUser();
  if (!user) redirect("/");
  return <main className="auth-center"><section className="card auth-card">
    <h2>You are signed in, but not a member here</h2>
    <p>This workspace holds one company&apos;s ad data, so only invited people can see it. Ask its owner to invite <strong>{user.email}</strong>, then open the link in the invite.</p>
    <SignOutButton />
  </section></main>;
}
