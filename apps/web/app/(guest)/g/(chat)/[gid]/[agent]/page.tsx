// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { notFound } from "next/navigation";
import { getGroup, guestGroupIds } from "@/lib/groups";
import { currentGuest } from "@/lib/guests";
import { isPastAgent } from "@/lib/guest-view";

/**
 * A direct conversation with one agent of one of the guest's groups (the layout renders it); another group 404s, and so
 * does an agent of another of the guest's groups. An agent no longer (or not yet) in the group's list still opens: its
 * conversation's history shows (lib/guest-threads.ts); a past agent of this group (it left, maybe for another of the
 * guest's groups) opens its past conversation here, read-only.
 */
export default async function AgentChat({ params }: { params: Promise<{ gid: string; agent: string }> }) {
  const s = await currentGuest();
  const { gid, agent } = await params;
  const ids = s ? guestGroupIds(s.guest.id) : [];
  const g = ids.includes(gid) ? getGroup(gid) : null;
  const a = decodeURIComponent(agent);
  if (!g || !/^[^/]{1,120}$/.test(a)) notFound();
  // an agent of another of the guest's groups belongs there (one agent, one conversation on the screen)
  if (!g.agents.includes(a) && ids.some((id) => id !== gid && getGroup(id)?.agents.includes(a)) && !(await isPastAgent(gid, a))) notFound();
  return null;
}
