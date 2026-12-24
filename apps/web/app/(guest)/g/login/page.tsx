// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { redirect } from "next/navigation";
import { AuthFrame } from "@/components/AuthFrame";
import { GuestLoginForm } from "@/components/guest/GuestLoginForm";
import { currentGuest } from "@/lib/guests";

export const metadata = { title: "Guest sign-in" };

export default async function GuestLoginPage() {
  if (await currentGuest()) redirect("/g");
  return (
    <AuthFrame title="Sign in" sub="For guests invited by the owner.">
      <GuestLoginForm />
    </AuthFrame>
  );
}
