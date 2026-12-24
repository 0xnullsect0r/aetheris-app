// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { notFound, redirect } from "next/navigation";
import { Room } from "@/components/guest/Room";
import { backendJson } from "@/lib/backend";
import { defaultAgent, getGroup, guestGroupIds } from "@/lib/groups";
import { currentGuest } from "@/lib/guests";

export const metadata = { title: "Room" };

type BGroup = { id: string; agents?: { project: string; title?: string; state?: string }[] };

export default async function RoomPage({ params }: { params: Promise<{ gid: string }> }) {
  const s = await currentGuest();
  if (!s) redirect("/g/login");
  const { gid } = await params;
  const mine = guestGroupIds(s.guest.id);
  const g = mine.includes(gid) ? getGroup(gid) : null;
  if (!g) notFound();
  const live = ((await backendJson<{ groups: BGroup[] }>("groups"))?.groups ?? []).find((x) => x.id === gid);
  const info = new Map((live?.agents ?? []).map((a) => [a.project, a]));
  const group = {
    id: g.id, name: g.name, default_agent: defaultAgent(g),
    agents: g.agents.map((p) => ({ project: p, title: info.get(p)?.title || p, state: info.get(p)?.state === "working" ? "working" : "idle" })),
  };
  const groups = mine.map((id) => getGroup(id)).filter((x) => !!x).map((x) => ({ id: x.id, name: x.name }));
  return <Room group={group} groups={groups} me={s.guest.name} />;
}
