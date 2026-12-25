// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { backendJson, backendToken, backendUrl } from "@/lib/backend";
import { ACTIONS, addressSlugs, BUILTIN, grantRows, guestAddresses, guestRules, listTokens, permissionRows, syncState } from "@/lib/grants";
import { listGuests, pendingInvite } from "@/lib/guests";

type Thread = { id: string; kind?: string; project?: string | null; title?: string; archived?: boolean };

/** The projects the orchestrator knows (for granting agents): key, title, archived. */
export async function knownProjects(): Promise<{ project: string; title: string; archived: boolean }[]> {
  const r = await backendJson<{ threads?: Thread[] } | Thread[]>("threads");
  const list = Array.isArray(r) ? r : r?.threads ?? [];
  return list.filter((t) => t.kind === "project" && t.project).map((t) => ({ project: t.project!, title: t.title || t.project!, archived: !!t.archived }));
}

/** Whether the orchestrator has the guests API: "ok", "pending" (older than 2026-12-24: 404/405) or "down". */
export async function guestsBackend(): Promise<"ok" | "pending" | "down"> {
  const token = backendToken();
  if (!token) return "down";
  try {
    const r = await fetch(`${backendUrl()}/app/v1/guests`, { headers: { authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(5000) });
    return r.ok ? "ok" : r.status === 404 || r.status === 405 ? "pending" : "down";
  } catch {
    return "down";
  }
}

/** Everything the Guests page shows. */
export async function adminState() {
  const [projects, backend] = await Promise.all([knownProjects(), guestsBackend()]);
  const slugs = addressSlugs();
  return {
    guests: listGuests().map((g) => ({
      ...g, agents: grantRows(g.id), rules: guestRules(g.id), permissions: permissionRows(g.id), addresses: g.status === "revoked" ? [] : guestAddresses(g, slugs),
      invite: pendingInvite(g.id), tokens: listTokens(g.id), sync: syncState(g.id),
    })),
    projects,
    actions: [...ACTIONS] as string[],
    builtin: BUILTIN,
    backend,
  };
}
