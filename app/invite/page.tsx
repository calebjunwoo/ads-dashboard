import SignInForm from "@/app/sign-in-form";
import AcceptInvite from "@/components/accept-invite";
import { currentUser } from "@/lib/connections";

export const dynamic = "force-dynamic";

export default async function InvitePage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token = "" } = await searchParams;
  const user = await currentUser();
  if (!user) return <SignInForm next={`/invite?token=${encodeURIComponent(token)}`} note="You have been invited to a workspace. Sign in or create an account with the email address the invite was sent to." />;
  return <AcceptInvite token={token} email={user.email} />;
}
