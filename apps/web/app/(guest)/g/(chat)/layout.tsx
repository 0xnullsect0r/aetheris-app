// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { redirect } from "next/navigation";
import { GuestApp } from "@/components/guest/GuestApp";
import { guestGroupIds } from "@/lib/groups";
import { currentGuest } from "@/lib/guests";
import { guestGroups } from "@/lib/guest-view";

export const metadata = { title: "Agents" };

/** The guest's app lives in the layout, so switching agents keeps the stream and every loaded conversation. */
export default async function GuestChatLayout({ children }: { children: React.ReactNode }) {
  const s = await currentGuest();
  if (!s) redirect("/g/login");
  const groups = await guestGroups(guestGroupIds(s.guest.id));
  return (
    <>
      <GuestApp me={s.guest.name} groups={groups} />
      {children}
    </>
  );
}
