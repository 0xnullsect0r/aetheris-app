// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { redirect } from "next/navigation";
import { SiteFrame } from "@/components/site/Frame";
import { Landing } from "@/components/site/Landing";
import { currentSession, needsSetup } from "@/lib/owner";
import { projects } from "@/lib/projects";

/** Signed in: the chat. Signed out: the project's website when this instance is it, else sign-in. */
export default async function Home() {
  if (process.env.AETHERIS_SITE !== "true") {
    if (await currentSession()) redirect("/chat");
    redirect(needsSetup() ? "/setup" : "/login");
  }
  return (
    <SiteFrame projects={await projects()}>
      <Landing />
    </SiteFrame>
  );
}
