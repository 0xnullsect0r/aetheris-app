// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useEffect, useState } from "react";
import type { AuditRow } from "@/lib/audit-log";

/** Settings → Audit: who did what, filterable by guest and agent, with a CSV export. */
export function AuditLog({ guests, agents }: { guests: { id: number; name: string }[]; agents: { id: string; name: string }[] }) {
  const [guest, setGuest] = useState("");
  const [group, setGroup] = useState("");
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [more, setMore] = useState(true);
  const q = (extra: Record<string, string> = {}) => new URLSearchParams({ ...(guest ? { guest } : {}), ...(group ? { agent: group } : {}), ...extra }).toString();
  useEffect(() => {
    setRows(null);
    void fetch(`/api/audit?${q()}`, { cache: "no-store" }).then(async (r) => {
      const d = r.ok ? ((await r.json()) as { rows: AuditRow[] }) : { rows: [] };
      setRows(d.rows);
      setMore(d.rows.length >= 200);
    });
  }, [guest, group]); // eslint-disable-line react-hooks/exhaustive-deps
  async function older() {
    const last = rows?.at(-1);
    if (!last) return;
    const r = await fetch(`/api/audit?${q({ before: String(last.ts) })}`, { cache: "no-store" });
    const d = r.ok ? ((await r.json()) as { rows: AuditRow[] }) : { rows: [] };
    setRows([...(rows ?? []), ...d.rows]);
    setMore(d.rows.length >= 200);
  }
  const name = (actor: string | null) => {
    const m = /^guest:(\d+)$/.exec(actor ?? "");
    return m ? guests.find((g) => g.id === Number(m[1]))?.name ?? actor : actor ?? "";
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2 items-center">
        <select className="field-input" aria-label="Guest" value={guest} onChange={(e) => setGuest(e.target.value)}>
          <option value="">Everyone</option>
          {guests.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
        <select className="field-input" aria-label="Agent" value={group} onChange={(e) => setGroup(e.target.value)}>
          <option value="">All agents</option>
          {agents.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
        <a className="btn btn-secondary" href={`/api/audit?${q({ format: "csv" })}`}>Export CSV</a>
      </div>
      {rows == null ? <p className="text-paper">Loading…</p> : rows.length === 0 ? <p className="text-paper">Nothing logged for this filter.</p> : (
        <div className="overflow-x-auto">
          <table className="matrix" data-testid="audit">
            <thead><tr><th scope="col">When</th><th scope="col">What</th><th scope="col">Who</th><th scope="col">Agent</th><th scope="col">Detail</th><th scope="col">Address</th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={`${r.ts}-${i}`}>
                  <td className="mono">{new Date(r.ts * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" })}</td>
                  <td className="mono">{r.action}{r.source === "backend" ? " ·b" : ""}</td>
                  <td>{name(r.actor)}</td>
                  <td>{agents.find((g) => g.id === r.group)?.name ?? r.group ?? ""}</td>
                  <td>{r.detail}</td>
                  <td className="mono">{r.ip ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows && more ? <button type="button" className="btn btn-secondary self-start" onClick={older}>Older</button> : null}
    </div>
  );
}
