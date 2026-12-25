// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { guestThreadsFromBackend } from "@/lib/guest-api";
import type { GuestCaller } from "@/lib/guest-auth";
import { folderRefs } from "@/lib/folders";
import type { GuestAgent } from "@/lib/guest-threads";

/**
 * The agents a guest (or token) may use, as the app shows them (docs/guests.md): each with its title, working or idle,
 * whether the guest sees its whole conversation, and the people pinged in it (to name a message's "to …"). From the
 * orchestrator's GET guest/threads; when that fails, the granted agents by key with `backend` saying why ("pending":
 * the orchestrator doesn't have the guest API yet; "down": unreachable), so the app says so instead of failing.
 * `folder`: the owner's sidebar folder the agent is in (names of that folder and those above it, nothing else).
 */
export async function guestAgentList(c: GuestCaller): Promise<{ agents: GuestAgent[]; backend: "ok" | "pending" | "down" }> {
  const b = await guestThreadsFromBackend(c);
  const by = new Map(b.threads.map((t) => [t.agent, t]));
  const folders = folderRefs();
  return {
    backend: b.status,
    agents: c.agents.map((p) => {
      const t = by.get(p);
      return {
        project: p, title: t?.title || p, state: t?.state === "working" ? "working" : "idle",
        history: t?.history === "full" ? "full" : "own",
        people: (t?.people ?? []).map((x) => ({ id: x.address, name: x.name })),
        ...(folders.has(p) ? { folder: folders.get(p) } : {}),
      };
    }),
  };
}
