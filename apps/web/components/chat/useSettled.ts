// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useEffect, useMemo, useState } from "react";
import type { ThreadInfo } from "@/components/chat/useAetheris";
import { settleTurns } from "@/lib/stale-turns";
import type { ThreadState } from "@/lib/timeline";

/** An agent thread's state with its stale open turns ended (lib/stale-turns.ts); re-checked every 30 s. */
export function useSettledState(state: ThreadState | undefined, info: ThreadInfo | null | undefined): ThreadState | undefined {
  const [tick, setTick] = useState(0);
  const project = info?.kind === "project";
  useEffect(() => {
    if (!project) return;
    const t = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, [project]);
  const workerState = info?.worker?.state;
  return useMemo(() => (project ? settleTurns(state, workerState, Date.now() / 1000) : state), [state, workerState, project, tick]);
}
