// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useEffect, useState } from "react";
import { getJson, postJson } from "@/components/api";

interface Folder { id: string; name: string; parent_id: string | null; agents: string[] }
interface Node extends Folder { children: Node[] }
interface State { folders: Folder[]; tree: Node[]; projects: { project: string; title: string; archived: boolean }[] }

/** The folders in tree order, each with its depth and full name ("Andrew / Lackner/LGI"). */
function flatten(tree: Node[]): { f: Folder; depth: number; label: string }[] {
  const out: { f: Folder; depth: number; label: string }[] = [];
  const walk = (n: Node, depth: number, above: string) => {
    const label = above ? `${above} / ${n.name}` : n.name;
    out.push({ f: n, depth, label });
    n.children.forEach((c) => walk(c, depth + 1, label));
  };
  tree.forEach((n) => walk(n, 0, ""));
  return out;
}

/**
 * Settings → Folders (docs/guests.md, "Sidebar folders"): the sidebar's collapsible drop-downs. Create, rename, nest
 * (move into another folder) and delete folders, and put each agent in one folder or none. Kept by the web app only.
 */
export function Folders({ say }: { say: (ok: boolean, text: string) => void }) {
  const [s, setS] = useState<State | null>(null);
  const [name, setName] = useState("");
  const [parent, setParent] = useState("");
  const [names, setNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void getJson<State>("/api/folders").then((r) => r && setS(r));
  }, []);

  async function act(body: Record<string, unknown>, done?: string) {
    setBusy(true);
    const r = await postJson("/api/folders", body);
    setBusy(false);
    if (!r.ok) return say(false, String(r.data.error ?? "That didn't work."));
    setS(r.data as unknown as State);
    if (done) say(true, done);
  }

  if (!s) return <p className="text-paper text-sm">Loading…</p>;
  const rows = flatten(s.tree);
  const home = new Map(s.folders.flatMap((f) => f.agents.map((p) => [p, f.id] as const)));
  // a folder can't go inside itself or one of its own subfolders
  const inside = (id: string) => {
    const out = new Set([id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const f of s.folders) if (f.parent_id && out.has(f.parent_id) && !out.has(f.id)) (out.add(f.id), grew = true);
    }
    return out;
  };
  const agents = [...s.projects.filter((p) => !p.archived), ...s.projects.filter((p) => p.archived)];
  return (
    <div className="flex flex-col gap-4">
      <p className="text-paper text-sm">Group agents in the sidebar under collapsible folders (nested if you like). Guests see the folders that hold their agents, by name.</p>
      <form className="flex flex-wrap gap-2" onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) void act({ action: "create", name, parent: parent || null }, `Folder “${name.trim()}” added.`).then(() => setName(""));
      }}>
        <input className="field-input flex-1 min-w-40" placeholder="New folder" aria-label="New folder name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        <select className="field-input w-48" aria-label="Inside" value={parent} onChange={(e) => setParent(e.target.value)}>
          <option value="">at the top</option>
          {rows.map((r) => <option key={r.f.id} value={r.f.id}>inside {r.label}</option>)}
        </select>
        <button type="submit" className="btn btn-secondary" disabled={busy || !name.trim()}>Add folder</button>
      </form>
      {rows.length ? (
        <ul className="flex flex-col gap-2" aria-label="Folders">
          {rows.map(({ f, depth }) => {
            const no = inside(f.id);
            const draft = names[f.id] ?? f.name;
            return (
              <li key={f.id} className="flex flex-wrap items-center gap-2" style={{ paddingLeft: `${depth * 1.25}rem` }}>
                <input className="field-input flex-1 min-w-32" aria-label={`Name of ${f.name}`} maxLength={60} value={draft} onChange={(e) => setNames({ ...names, [f.id]: e.target.value })} />
                {draft.trim() && draft !== f.name ? <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void act({ action: "rename", id: f.id, name: draft }, "Renamed.")}>Rename</button> : null}
                <select className="field-input w-48" aria-label={`Where ${f.name} sits`} value={f.parent_id ?? ""} disabled={busy} onChange={(e) => void act({ action: "move", id: f.id, parent: e.target.value || null })}>
                  <option value="">at the top</option>
                  {rows.filter((r) => !no.has(r.f.id)).map((r) => <option key={r.f.id} value={r.f.id}>inside {r.label}</option>)}
                </select>
                <button type="button" className="btn-danger" disabled={busy} onClick={() => {
                  if (confirm(`Delete the folder “${f.name}”? Its agents and subfolders move out of it.`)) void act({ action: "delete", id: f.id }, "Folder deleted.");
                }}>Delete</button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {rows.length && agents.length ? (
        <div className="flex flex-col gap-2">
          <p className="setting__hint">Agents</p>
          {agents.map((p) => (
            <label key={p.project} className="flex flex-wrap items-center gap-2">
              <span className="flex-1 min-w-32">{p.title}{p.archived ? " (archived)" : ""}</span>
              <select className="field-input w-56" aria-label={`Folder for ${p.title}`} value={home.get(p.project) ?? ""} disabled={busy} onChange={(e) => void act({ action: "assign", project: p.project, folder: e.target.value || null })}>
                <option value="">no folder</option>
                {rows.map((r) => <option key={r.f.id} value={r.f.id}>{r.label}</option>)}
              </select>
            </label>
          ))}
        </div>
      ) : null}
    </div>
  );
}
