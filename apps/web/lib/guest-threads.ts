// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import type { FolderRef } from "@/lib/folder-tree";

/**
 * A guest's threads (docs/guests.md), pure: one per granted agent, that agent's own thread (backend `project:<agent>`,
 * the guest's thread id is the agent key), seen through the orchestrator's guest view. Used by
 * components/guest/useGuestAetheris.ts; tested in test/guest-threads.test.ts.
 */

export interface GuestAgent {
  project: string;
  title: string;
  state: string;
  /** "full": the guest sees the agent's whole conversation; "own": only their own exchanges with it. */
  history?: "full" | "own";
  /** People pinged in this thread ("sam" → "Sam", "sam-claude" → "Sam's Claude"), to name a message's `to`. */
  people?: { id: string; name: string }[];
  /** The owner's sidebar folder it is in (lib/folder-tree.ts): the guest's sidebar groups by it. */
  folder?: FolderRef;
}
export interface GuestEvent { id?: number; ts: number; thread: string; agent?: string; kind: string; data: Record<string, unknown> }

/** Display names for what a message in `agent`'s thread can be addressed to (toTag): agents by title, people by name. */
export function targetNamer(agents: GuestAgent[], agent: string): (id: string) => string | undefined {
  const names = new Map<string, string>([["aetheris", "Aetheris"]]);
  for (const a of agents) if (a.title) names.set(a.project, a.title);
  for (const p of agents.find((x) => x.project === agent)?.people ?? []) names.set(p.id, p.name);
  return (id) => names.get(id);
}

/** A backend thread (`project:<agent>`) → the guest's thread id (the agent), or null. */
export function threadKey(thread: string | undefined): string | null {
  if (!thread?.startsWith("project:")) return null;
  const k = thread.slice(8);
  return k && !k.includes("/") ? k : null;
}

export interface GuestThread {
  /** The agent key. */
  id: string;
  title: string;
  busy: boolean;
  last: { ts: number; preview: string; event_id: number } | null;
  history: "full" | "own";
  folder?: FolderRef;
}

/**
 * Every thread a guest sees: their agents, in the order given (the grants'), each with its last message.
 * `last` shows the newest message by time (events arrive in no useful order: older pages are appended after newer
 * ones, and a row copied in from the old rooms has a high id but an old time), while its `event_id` is the highest
 * message id the thread has: the unread watermark (DesktopApp) and the stream's resume point go by id.
 */
export function guestThreads(agents: GuestAgent[], events: Record<string, GuestEvent[]>, working: Record<string, boolean> = {}): GuestThread[] {
  return agents.map((a) => {
    const msgs = (events[a.project] ?? []).filter((e): e is GuestEvent & { id: number } => e.kind === "message" && e.id != null);
    const l = msgs.length ? byTime(msgs).at(-1)! : null;
    const top = msgs.reduce((m, e) => Math.max(m, e.id), 0);
    return {
      id: a.project, title: a.title || a.project, busy: working[a.project] ?? a.state === "working",
      last: l ? { ts: l.ts, preview: String(l.data.text ?? ""), event_id: top } : null,
      history: a.history === "full" ? "full" : "own",
      ...(a.folder ? { folder: a.folder } : {}),
    };
  });
}

/** The guest route of an agent thread's history. */
export const eventsUrl = (agent: string) => `/api/g/agents/${encodeURIComponent(agent)}/events`;

/**
 * Events in display order: by time, ties by id. History pages come by id (the newest page, then `before` the oldest
 * id), but a copied-in row (old room history folded into the thread) has a high id and an old time, so a thread renders by `ts`.
 */
export const byTime = <E extends { ts: number; id?: number }>(list: E[]) => [...list].sort((a, b) => a.ts - b.ts || (a.id ?? 0) - (b.id ?? 0));

/** Someone a guest can address a note to in an agent's thread: an address ("sam", "sam-claude") and its name. */
export interface Recipient { id: string; name: string }

/**
 * Whom the guest's composer offers besides the agent (its "To: <agent> ▾"): the people in that agent's thread
 * (GET guest/threads `people`: the guests granted that agent, by address), and the guest's own AI, even before
 * anyone has pinged it there. Never the guest's own person address(es) (`mine`), the agents or "aetheris". The
 * orchestrator checks the addresses again (POST .../messages `to`).
 */
export function recipients(agents: GuestAgent[], agent: string, own: Recipient[] = [], mine: string[] = []): Recipient[] {
  const skip = new Set<string>(["aetheris", ...agents.map((a) => a.project), ...mine]);
  const out = new Map<string, Recipient>();
  for (const p of [...(agents.find((a) => a.project === agent)?.people ?? []), ...own]) {
    if (!p.id || skip.has(p.id) || out.has(p.id)) continue;
    out.set(p.id, { id: p.id, name: p.name || p.id });
  }
  return [...out.values()];
}

/**
 * The guest app's connection badge. "pending": the orchestrator is behind (the "Backend update pending" note says
 * so) — one calm state, not a red "offline" too. Otherwise "live" while the stream is up (that is reaching the
 * orchestrator, whatever the page load said), and "offline" (red) only when the web can't reach it.
 */
export function connState(backend: "ok" | "pending" | "down", connected: boolean): { ok: "true" | "false" | "pending"; label: string; title: string } {
  if (backend === "pending") return { ok: "pending", label: "update pending", title: "The orchestrator is being updated" };
  if (connected) return { ok: "true", label: "live", title: "Live" };
  return { ok: "false", label: "offline", title: backend === "down" ? "The orchestrator can't be reached" : "Reconnecting" };
}
