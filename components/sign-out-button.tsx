"use client";

import { authClient } from "@/lib/auth-client";

export default function SignOutButton() {
  return <button className="button" onClick={async () => { await authClient.signOut(); window.location.assign("/"); }}>Sign out</button>;
}
