// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { redirect } from "next/navigation";
import { GuestApp } from "@/components/guest/GuestApp";
import { guestAddresses, guestAgents } from "@/lib/grants";
import { currentGuest } from "@/lib/guests";
import { guestAgentList } from "@/lib/guest-view";

export const metadata = { title: "Agents" };

/** The guest's app lives in the layout, so switching agents keeps the stream and every loaded thread. */
export default async function GuestChatLayout({ children }: { children: React.ReactNode }) {
  const s = await currentGuest();
  if (!s) redirect("/g/login");
  const { agents, backend } = await guestAgentList({ kind: "guest", guest: s.guest, session: s, agents: guestAgents(s.guest.id) });
  return (
    <>
      <GuestApp me={s.guest.name} meId={s.guest.id} addresses={guestAddresses(s.guest).filter((a) => a.kind === "person").map((a) => a.id)} agents={agents} backend={backend} />
      {children}
    </>
  );
}
