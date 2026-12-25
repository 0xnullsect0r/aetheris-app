// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

import { isWorking } from "@/lib/worker-status";

interface Listed { id: string; kind: string; worker: { state?: string | null } | null }

/**
 * A re-read thread list that keeps the old objects where nothing changed: the old array itself when the whole list is
 * the same (React skips the render), else each unchanged thread's old object (rows can skip theirs).
 */
export function shareThreads<T extends { id: string }>(cur: T[] | null, next: T[]): T[] {
  if (!cur) return next;
  const old = new Map(cur.map((t) => [t.id, t]));
  let same = cur.length === next.length;
  const out = next.map((t, i) => {
    const o = old.get(t.id);
    const keep = o && JSON.stringify(o) === JSON.stringify(t) ? o : t;
    if (keep !== cur[i]) same = false;
    return keep;
  });
  return same ? cur : out;
}

/**
 * The list says this thread's worker isn't working while the thread shows activity: the list is stale. Only for an
 * agent's own thread (a project), not the main conversation or a room.
 */
export function listLags(threads: Listed[] | null, thread: string): boolean {
  const t = threads?.find((x) => x.id === thread);
  return !!t && t.kind === "project" && !!t.worker && !isWorking(t.worker.state);
}
