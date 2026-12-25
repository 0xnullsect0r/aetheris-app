// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { backendJson } from "@/lib/backend";
import { ACTIONS, BUILTIN, clashes, guestGroupIds, listGroups, listTokens, permissionRows, syncState } from "@/lib/groups";
import { listGuests, pendingInvite } from "@/lib/guests";

type Thread = { id: string; kind?: string; project?: string | null; title?: string; archived?: boolean; worker?: { busy?: boolean } | null };

/** The projects the backend knows (for picking a group's agents): key, title, archived. */
export async function knownProjects(): Promise<{ project: string; title: string; archived: boolean }[]> {
  const r = await backendJson<{ threads?: Thread[] } | Thread[]>("threads");
  const list = Array.isArray(r) ? r : r?.threads ?? [];
  return list.filter((t) => t.kind === "project" && t.project).map((t) => ({ project: t.project!, title: t.title || t.project!, archived: !!t.archived }));
}

/** Everything the Guests & groups page shows. */
export async function adminState() {
  return {
    groups: listGroups().map((g) => ({ ...g, permissions: permissionRows(g.id), sync: syncState(g.id) })),
    guests: listGuests().map((g) => ({ ...g, groups: guestGroupIds(g.id), invite: pendingInvite(g.id), tokens: listTokens(g.id) })),
    projects: await knownProjects(),
    actions: [...ACTIONS] as string[],
    /** Agents a guest has in two of their groups (break the one-agent-one-group rule; fix by removing one). */
    clashes: clashes(),
    builtin: BUILTIN,
  };
}
