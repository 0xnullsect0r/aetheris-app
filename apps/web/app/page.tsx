// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (the Aethero General Public License)
import { redirect } from "next/navigation";
import { Landing } from "@/components/site/Landing";
import { currentSession, needsSetup } from "@/lib/owner";

/** Signed in: the chat. Signed out: the project's website when this instance is it, else sign-in. */
export default async function Home() {
  if (await currentSession()) redirect("/chat");
  if (process.env.AETHERIS_SITE === "true") return <Landing />;
  redirect(needsSetup() ? "/setup" : "/login");
}
