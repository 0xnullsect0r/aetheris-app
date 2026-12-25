// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import type { Recipient } from "@/lib/guest-threads";

/**
 * The guest composer's small "To: <agent> ▾" (docs/guests.md): the agent by default, or one of the people in that
 * agent's thread for a note to them only (POST /api/g/agents/<agent>/messages `to`). A native select, so a phone
 * opens its own picker. Nothing at all when there is nobody but the agent to choose.
 */
export function ToPicker({ agent, options, value, onChange }: { agent: string; options: Recipient[]; value: string; onChange: (id: string) => void }) {
  if (!options.length) return null;
  const chosen = options.find((o) => o.id === value);
  return (
    <label className="g-to" data-people={chosen ? true : undefined}>
      <span className="g-to__label">To:</span>
      <span className="g-to__pick">
        <select value={chosen ? chosen.id : ""} onChange={(e) => onChange(e.target.value)} aria-label="Send to">
          <option value="">{agent}</option>
          {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
        <span aria-hidden className="g-to__caret">▾</span>
      </span>
      {chosen ? <span className="g-to__hint">a note to {chosen.name}, not {agent}</span> : null}
    </label>
  );
}

/** The recipient chosen in a ToPicker → the send's `to` and the pending note's tag name (undefined: the agent). */
export const pickedTo = (options: Recipient[], value: string): { to?: string; name?: string } => {
  const o = options.find((x) => x.id === value);
  return o ? { to: o.id, name: o.name } : {};
};
