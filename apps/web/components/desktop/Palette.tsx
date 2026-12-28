// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useEffect, useRef, useState } from "react";
import { modKey } from "@/components/desktop/context";
import { rank } from "@/lib/fuzzy";
import { SLASH_COMMANDS } from "@/lib/slash";
import { StatusTag } from "@/components/chat/StatusTag";
import type { StatusInput } from "@/lib/project-status";

export interface PaletteItem {
  id: string;
  group: "Threads" | "Actions" | "Messages" | "Older messages";
  label: string;
  /** Extra text matched too (cwd, state, …) and shown dim. */
  hint?: string;
  keys?: string;
  /** State dot for thread rows. */
  dot?: string;
  /** A project row: its one status tag (lib/project-status.ts) after the label. */
  status?: StatusInput;
  run: () => void;
}

/** Indices of the first case-insensitive occurrence of `q` in `text` (for a message search hit). */
function substringAt(text: string, q: string): number[] {
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  return i < 0 ? [] : Array.from({ length: q.length }, (_, k) => i + k);
}

function Highlight({ text, indices }: { text: string; indices: number[] }) {
  if (!indices.length) return <>{text}</>;
  const set = new Set(indices);
  return <>{[...text].map((c, i) => (set.has(i) ? <mark key={i}>{c}</mark> : <span key={i}>{c}</span>))}</>;
}

/** Ctrl/Cmd+K: jump to any thread (fuzzy) or run an action. */
export function Palette({ items, placeholder, onClose, search, searchAll }: {
  items: PaletteItem[];
  placeholder: string;
  onClose: () => void;
  search?: (q: string) => PaletteItem[];
  /** Server-side search over all history (debounced); hits already loaded are left out by the caller. */
  searchAll?: (q: string) => Promise<PaletteItem[]>;
}) {
  const [q, setQ] = useState("");
  const [remote, setRemote] = useState<{ q: string; items: PaletteItem[]; busy: boolean }>({ q: "", items: [], busy: false });
  // The caller's function changes identity on every render: keep the latest in a ref so the search runs
  // once per query (debounced), not on every render.
  const searchAllRef = useRef(searchAll);
  searchAllRef.current = searchAll;
  const canSearchAll = !!searchAll;
  useEffect(() => {
    const t = q.trim();
    if (!canSearchAll || t.length < 3) return;
    let live = true;
    const timer = setTimeout(() => {
      setRemote((r) => ({ ...r, q: t, busy: true }));
      void searchAllRef.current?.(t).then((items) => {
        if (live) setRemote({ q: t, items, busy: false });
      });
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, canSearchAll]);
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => input.current?.focus(), []);
  const hits = rank(items, q, (x) => x.label);
  // Typed 3+ characters: matching messages of the loaded threads come after threads and actions.
  const found = search && q.trim().length >= 3 ? search(q.trim()).map((item) => ({ item, hit: { score: 0, indices: substringAt(item.label, q.trim()) } })) : [];
  const older =
    searchAll && remote.q === q.trim() && q.trim().length >= 3
      ? remote.items.filter((x) => !found.some((f) => f.item.id === x.id)).map((item) => ({ item, hit: { score: 0, indices: substringAt(item.label, q.trim()) } }))
      : [];
  const shown = q ? [...hits, ...found, ...older] : [...hits.filter((h) => h.item.group === "Threads"), ...hits.filter((h) => h.item.group === "Actions")];
  const searching = !!searchAll && q.trim().length >= 3 && (remote.busy || remote.q !== q.trim());
  const cur = Math.min(sel, Math.max(0, shown.length - 1));
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [cur]);
  const run = (i: number) => {
    const h = shown[i];
    if (!h) return;
    onClose();
    h.item.run();
  };
  let lastGroup = "";
  return (
    <div className="dk-modal" role="presentation" onMouseDown={onClose}>
      <div className="dk-palette" role="dialog" aria-modal="true" aria-label="Command palette" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dk-palette__in">
          <span className="dp-gt" aria-hidden>&gt;</span>
          <input
            ref={input}
            value={q}
            placeholder={placeholder}
            aria-label={placeholder}
            aria-controls="dk-palette-list"
            onChange={(e) => {
              setQ(e.target.value);
              setSel(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || (e.key === "n" && e.ctrlKey)) {
                e.preventDefault();
                setSel((cur + 1) % Math.max(1, shown.length));
              } else if (e.key === "ArrowUp" || (e.key === "p" && e.ctrlKey)) {
                e.preventDefault();
                setSel((cur - 1 + shown.length) % Math.max(1, shown.length));
              } else if (e.key === "Enter") {
                e.preventDefault();
                run(cur);
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                onClose();
              }
            }}
          />
        </div>
        <ul className="dk-palette__list" id="dk-palette-list" role="listbox" ref={list}>
          {shown.length === 0 ? <li className="dk-palette__none">Nothing matches.</li> : null}
          {shown.map((h, i) => {
            const head = h.item.group !== lastGroup && (!q || h.item.group === "Messages" || h.item.group === "Older messages") ? h.item.group : null;
            lastGroup = h.item.group;
            return (
              <li key={h.item.id} role="option" aria-selected={i === cur}>
                {head ? <p className="dk-palette__group">{head}</p> : null}
                <button type="button" onMouseMove={() => setSel(i)} onClick={() => run(i)}>
                  {h.item.dot != null ? <span className="dk-dot" data-state={h.item.dot} aria-hidden /> : <span className="dk-palette__glyph" aria-hidden>›</span>}
                  <span className="dk-palette__label"><Highlight text={h.item.label} indices={h.hit.indices} /></span>
                  {h.item.status ? <StatusTag t={h.item.status} /> : null}
                  {h.item.hint ? <span className="dk-palette__hint">{h.item.hint}</span> : null}
                  {h.item.keys ? <span className="dk-key">{h.item.keys}</span> : null}
                </button>
              </li>
            );
          })}
        </ul>
        <p className="dk-palette__foot">↑↓ move · Enter run · Esc close{searching ? " · searching all history…" : ""}</p>
      </div>
    </div>
  );
}

/** "?": every shortcut and slash command on one sheet. */
export function ShortcutSheet({ onClose }: { onClose: () => void }) {
  const m = modKey();
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "?") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [onClose]);
  const rows: [string, string][] = [
    [`${m}+K`, "Command palette: jump to a thread, run an action"],
    [`${m}+B`, "Show / hide the sidebar"],
    [`${m}+I`, "Show / hide the inspector"],
    ["Esc", "Interrupt the running turn (prompt empty or not focused; twice when it holds text)"],
    ["Alt+↑ / Alt+↓", "Previous / next thread (also Ctrl+Tab where the browser allows it)"],
    ["/", "Focus the prompt"],
    ["↑ / ↓ in an empty prompt", "Recall earlier messages of this thread"],
    ["Shift+Tab in the prompt", "Switch the target: worker / Aetheris"],
    ["1 – 9, Enter", "Choose an option of the open question, then send it (Esc cancels)"],
    ["g g / G, Home / End", "Top / bottom of the transcript"],
    ["j / k, PageUp / PageDown", "Scroll the transcript"],
    ["o", "Collapse / show tool output"],
    ["z", "Collapse / expand all finished turns"],
    ["?", "This sheet"],
  ];
  return (
    <div className="dk-modal" role="presentation" onMouseDown={onClose}>
      <div className="dk-sheet" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dk-sheet__head"><b>Keyboard</b><span className="dk-dim">Esc to close</span></div>
        <div className="dk-sheet__cols">
          <dl className="dk-sheet__keys">
            {rows.map(([k, v]) => (
              <div key={k}><dt><span className="dk-key">{k}</span></dt><dd>{v}</dd></div>
            ))}
          </dl>
          <div>
          <p className="dk-rail__label">Prompt commands</p>
          <dl className="dk-sheet__keys">
            {SLASH_COMMANDS.map((c) => (
              <div key={c.name}><dt><span className="dk-key">/{c.name}{c.arg ? ` ${c.arg}` : ""}</span></dt><dd>{c.hint}{c.project ? " (project threads)" : ""}</dd></div>
            ))}
            <div><dt><span className="dk-key">//text</span></dt><dd>Send text that starts with a slash</dd></div>
          </dl>
          </div>
        </div>
      </div>
    </div>
  );
}
