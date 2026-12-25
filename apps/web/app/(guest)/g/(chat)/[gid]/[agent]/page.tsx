// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { notFound } from "next/navigation";
import { getGroup, guestGroupIds } from "@/lib/groups";
import { currentGuest } from "@/lib/guests";

/** A direct conversation with one agent of one of the guest's groups (the layout renders it); anything else 404s. */
export default async function AgentChat({ params }: { params: Promise<{ gid: string; agent: string }> }) {
  const s = await currentGuest();
  const { gid, agent } = await params;
  const g = s && guestGroupIds(s.guest.id).includes(gid) ? getGroup(gid) : null;
  if (!g || !g.agents.includes(decodeURIComponent(agent))) notFound();
  return null;
}
