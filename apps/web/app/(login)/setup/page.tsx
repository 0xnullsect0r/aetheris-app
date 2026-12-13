// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { redirect } from "next/navigation";
import { AuthFrame } from "@/components/AuthFrame";
import { SetupForm } from "@/components/SetupForm";
import { needsSetup } from "@/lib/owner";

export const metadata = { title: "Set up" };

export default function SetupPage() {
  if (!needsSetup()) redirect("/login");
  return (
    <AuthFrame title="Set up this instance" sub="You become its one owner. Nobody else can sign in.">
      <SetupForm needsToken={!!process.env.SETUP_TOKEN?.trim()} />
    </AuthFrame>
  );
}
