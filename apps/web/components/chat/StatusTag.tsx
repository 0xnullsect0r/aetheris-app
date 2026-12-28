// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useState, type KeyboardEvent, type MouseEvent } from "react";
import { projectStatus, type StatusInput } from "@/lib/project-status";

/**
 * A project's one status tag (lib/project-status.ts): a short label coloured by tone; a tap (or Enter) shows the
 * detail without opening the row it sits in. `withDetail`: the detail always shows beside it (thread headers).
 */
export function StatusTag({ t, withDetail = false }: { t: StatusInput; withDetail?: boolean }) {
  const s = projectStatus(t);
  const [open, setOpen] = useState(false);
  const toggle = (e: MouseEvent | KeyboardEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setOpen((o) => !o);
  };
  return (
    <span className="status-tag-wrap">
      <span
        className="status-tag"
        data-tone={s.tone}
        data-status={s.kind}
        role="button"
        tabIndex={0}
        aria-expanded={withDetail ? undefined : open}
        aria-label={`Status: ${s.label}. ${s.detail}`}
        title={s.detail}
        onClick={toggle}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " " ? toggle(e) : undefined)}
      >
        {s.label}
      </span>
      {withDetail ? <span className="status-tag__detail">{s.detail}</span> : open ? <span className="status-tag__pop" role="status">{s.detail}</span> : null}
    </span>
  );
}
