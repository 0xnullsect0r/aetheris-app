// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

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
