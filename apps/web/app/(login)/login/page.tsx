// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { redirect } from "next/navigation";
import { AuthFrame } from "@/components/AuthFrame";
import { LoginForm } from "@/components/LoginForm";
import { currentSession, needsSetup } from "@/lib/owner";
import { instanceName } from "@/lib/public-url";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  if (needsSetup()) redirect("/setup");
  const { next } = await searchParams;
  const safe = next && next.startsWith("/") && !next.startsWith("//") ? next : "/chat";
  if (await currentSession()) redirect(safe);
  return (
    <AuthFrame title={`Sign in to ${instanceName()}`} sub="This instance has one owner.">
      <LoginForm next={safe} />
    </AuthFrame>
  );
}
