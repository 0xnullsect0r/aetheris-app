// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

import { parseRun, runTone, runWord } from "@/lib/run-state";

/** A project's run state (lib/run-state.ts) as a small chip; the reason is its tooltip. Nothing on older backends. */
export function RunChip({ run, withReason = false }: { run: unknown; withReason?: boolean }) {
  const r = parseRun(run);
  if (!r) return null;
  const label = `${runWord(r.state)}${r.reason ? `: ${r.reason}` : ""}`;
  return (
    <span className="run-chip" data-tone={runTone(r.state)} data-run={r.state} title={r.reason || runWord(r.state)} aria-label={`Run state ${label}`}>
      {runWord(r.state)}
      {withReason && r.reason ? <span className="run-chip__reason">{r.reason}</span> : null}
    </span>
  );
}
