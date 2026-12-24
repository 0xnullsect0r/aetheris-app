// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { redirect } from "next/navigation";
import { AuthFrame } from "@/components/AuthFrame";
import { GuestAccount } from "@/components/guest/GuestAccount";
import { currentGuest } from "@/lib/guests";

export const metadata = { title: "Account" };

export default async function GuestAccountPage() {
  const s = await currentGuest();
  if (!s) redirect("/g/login");
  return (
    <AuthFrame title="Your account">
      <GuestAccount name={s.guest.name} passkeys={s.guest.passkeys} hasPassword={s.guest.has_password} />
    </AuthFrame>
  );
}
