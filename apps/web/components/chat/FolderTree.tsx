// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { branchCount, type FolderBranch } from "@/lib/folder-tree";
import { stableOrder } from "@/lib/stable-order";

/**
 * Sidebar folders as collapsible drop-downs (docs/guests.md, "Sidebar folders"): each folder a <details>, its agents
 * and then its subfolders inside. The owner's sidebar (desktop and phone) and a guest's use it; the caller draws the
 * rows. Which folders are collapsed is kept per browser (localStorage, by `storageKey`); folders start open.
 */

const listeners = new Set<() => void>();
const read = (key: string): string => {
  try {
    return localStorage.getItem(key) ?? "[]";
  } catch {
    return "[]";
  }
};
const subscribe = (f: () => void) => {
  listeners.add(f);
  const onStorage = (e: StorageEvent) => e.key?.startsWith("aetheris.folders") && f();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(f);
    window.removeEventListener("storage", onStorage);
  };
};
function write(key: string, ids: Set<string>) {
  try {
    localStorage.setItem(key, JSON.stringify([...ids].sort()));
  } catch {
    // private mode: collapsed state lasts until reload
  }
  listeners.forEach((f) => f());
}
const parse = (raw: string): Set<string> => {
  try {
    const v = JSON.parse(raw);
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
};

/**
 * The collapsed folders, and a setter. A string snapshot, so a poll that re-renders the sidebar sees the same value
 * (no remounts, no reopened folders). The folders holding the current thread (`open`) are opened when it changes.
 */
export function useCollapsed(storageKey: string, open: string[]): { collapsed: Set<string>; setOpen: (id: string, open: boolean) => void } {
  const raw = useSyncExternalStore(subscribe, () => read(storageKey), () => "[]");
  const collapsed = useMemo(() => parse(raw), [raw]);
  const setOpen = useCallback((id: string, isOpen: boolean) => {
    const cur = parse(read(storageKey));
    if (isOpen === !cur.has(id)) return;
    if (isOpen) cur.delete(id);
    else cur.add(id);
    write(storageKey, cur);
  }, [storageKey]);
  const want = open.join("\n");
  useEffect(() => {
    if (!want) return;
    const cur = parse(read(storageKey));
    const ids = want.split("\n");
    if (ids.some((id) => cur.has(id))) {
      ids.forEach((id) => cur.delete(id));
      write(storageKey, cur);
    }
  }, [want, storageKey]);
  return { collapsed, setOpen };
}

export interface FolderTreeProps<T> {
  roots: FolderBranch<T>[];
  row: (t: T) => React.ReactNode;
  itemKey: (t: T) => string;
  storageKey: string;
  /** The folder ids holding the current thread (lib/folder-tree.ts refChain): opened. */
  open?: string[];
  /** The narrow (icon) rail: a folder's summary is its first two letters. */
  compact?: boolean;
}

export function FolderTree<T>({ roots, row, itemKey, storageKey, open = [], compact = false }: FolderTreeProps<T>) {
  const { collapsed, setOpen } = useCollapsed(storageKey, open);
  return <>{roots.map((n) => <Folder key={n.id} n={n} depth={0} row={row} itemKey={itemKey} collapsed={collapsed} setOpen={setOpen} compact={compact} />)}</>;
}

/**
 * One folder and what's inside it. A module-level component on purpose (as GroupTree's Node in 6b9c560): declared
 * inside FolderTree it would be a new component type each render, so every poll would remount the tree (the rail
 * jumping back to the top, collapsed folders reopening).
 */
function Folder<T>({ n, depth, row, itemKey, collapsed, setOpen, compact, order }: {
  n: FolderBranch<T>;
  order?: number;
  depth: number;
  row: (t: T) => React.ReactNode;
  itemKey: (t: T) => string;
  collapsed: Set<string>;
  setOpen: (id: string, open: boolean) => void;
  compact: boolean;
}) {
  const isOpen = !collapsed.has(n.id);
  const count = branchCount(n);
  return (
    <details className="f-tree" style={order != null ? { order } : undefined} open={isOpen} data-depth={depth} data-folder={n.id} data-compact={compact || undefined}
      onToggle={(e) => setOpen(n.id, (e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="f-tree__head" title={compact ? `${n.name} · ${count}` : undefined}>
        <span className="f-tree__chev" aria-hidden>›</span>
        {compact ? <span className="f-tree__mono">{n.name.slice(0, 2)}</span> : <><span className="f-tree__name">{n.name}</span><span className="f-tree__count">{count}</span></>}
      </summary>
      <div className="f-tree__body">
        {/* stable DOM order, live order by CSS (lib/stable-order.ts): a status tick never moves a node */}
        {stableOrder(n.items, itemKey).map((r) => <div key={r.key} className="f-tree__item" style={{ order: r.order }}>{row(r.item)}</div>)}
        {n.children.map((c, i) => <Folder key={c.id} order={n.items.length + i} n={c} depth={depth + 1} row={row} itemKey={itemKey} collapsed={collapsed} setOpen={setOpen} compact={compact} />)}
      </div>
    </details>
  );
}
