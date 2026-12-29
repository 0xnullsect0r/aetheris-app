// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef } from "react";
import { ago, plain, stateWord, threadState } from "@/components/chat/ChatApp";
import type { ThreadInfo } from "@/components/chat/useAetheris";
import { modKey } from "@/components/desktop/context";
import { GearIcon } from "@/components/icons";
import { Mark } from "@/components/Mark";
import { rowLine } from "@/lib/worker-status";
import { useMode } from "@/components/desktop/mode";
import { FolderTree } from "@/components/chat/FolderTree";
import { groupByFolder, refChain } from "@/lib/folder-tree";
import { StatusTag } from "@/components/chat/StatusTag";
import { stableOrder } from "@/lib/stable-order";
import { archivedGroups, projectStatus } from "@/lib/project-status";

const threadKey = (t: ThreadInfo) => t.id;

function Row({ t, current, split, unread, compact }: { t: ThreadInfo; current: string; split: string | null; unread: boolean; compact: boolean }) {
  const mode = useMode();
  const href = mode.href;
  const st = threadState(t);
  const project = t.kind === "project";
  // a project shows one status (lib/project-status.ts): the tag, or in the compact rail its dot
  const status = project ? projectStatus(t) : null;
  const line = st === "running" || (st === "background" && !project) ? rowLine(t.worker, Date.now() / 1000) : null;
  const name = t.kind === "main" ? "Aetheris" : t.title;
  const here = current === t.id ? "page" : undefined;
  if (compact) {
    return (
      <Link className="dk-row dk-row--compact" href={href(t.id)} aria-current={here} title={`${name}${status ? ` · ${status.label}` : st && st !== "none" ? ` · ${stateWord(st)}` : ""}`} aria-label={name}>
        <span className="dk-dot" data-state={t.kind === "main" ? "main" : status ? status.kind : st} aria-hidden />
        <span className="dk-row__mono">{name.slice(0, 2)}</span>
        {t.pending_questions ? <span className="dk-row__q" aria-label={`${t.pending_questions} open questions`}>?</span> : unread ? <span className="dk-row__unread" aria-label="Unread" /> : null}
      </Link>
    );
  }
  const row = (
    <Link className="dk-row" href={href(t.id)} aria-current={here} data-split={split === t.id || undefined} data-unread={unread || undefined} data-archived={t.archived || undefined}>
      {project ? <span aria-hidden /> : <span className="dk-dot" data-state={t.kind === "main" ? "main" : st} aria-hidden title={st && st !== "none" ? stateWord(st) : undefined} />}
      <span className="dk-row__name">{name}</span>
      <span className="dk-row__right">
        {t.pending_questions && !project ? <span className="dk-row__badge" aria-label={`${t.pending_questions} open questions`}>{t.pending_questions}?</span> : null}
        {unread ? <span className="dk-row__unread" aria-label="Unread" /> : null}
        <span className="dk-row__time">{t.last ? ago(t.last.ts) : ""}</span>
      </span>
      {t.shared_with?.length ? <span className="dk-row__shared" title={`Shared with ${t.shared_with.join(", ")}: they talk to this agent in this thread`}>shared with {t.shared_with.join(", ")}</span> : null}
      {/* the project's one status, on its own line so the name keeps the width */}
      {project ? <span className="dk-row__status"><StatusTag t={t} /></span> : null}
      <span className="dk-row__line" data-state={line ? st : undefined}>
        {line ?? (st && st !== "none" && t.kind !== "main" && !project && !t.archived ? `${stateWord(st)}${t.last?.preview ? ` · ${plain(t.last.preview)}` : ""}` : t.last?.preview ? plain(t.last.preview) : "")}
      </span>
    </Link>
  );
  // a running agent's Stop lives in the inspector's Thread tab and the pane header, not on the row
  return row;
}

/**
 * The left rail: main, the projects with live state, archived ones folded away. An agent shared with guests says so
 * on its row (docs/guests.md). The owner's sidebar folders are collapsible drop-downs (subfolders nested) above the
 * agents in none; a guest's rail is their agents' threads, in the same folders (only those holding their agents).
 */
export function Rail({ threads, current, split, unread, open, onToggle, onPalette, top }: { threads: ThreadInfo[] | null; current: string; split: string | null; unread: (t: ThreadInfo) => boolean; open: boolean; onToggle: () => void; onPalette: () => void; top?: React.ReactNode }) {
  const mode = useMode();
  const live = useMemo(() => threads?.filter((t) => !t.archived) ?? [], [threads]);
  const archived = threads?.filter((t) => t.archived) ?? [];
  const mod = modKey();
  // Folders (docs/guests.md, "Sidebar folders"): the main conversation stays on top, never in one.
  const tree = useMemo(() => groupByFolder(live.filter((t) => t.kind !== "main"), (t) => t.folder), [live]);
  const main = live.filter((t) => t.kind === "main");
  const openChain = refChain(threads?.find((t) => t.id === current)?.folder);
  const storageKey = mode.guest ? "aetheris.folders.guest" : "aetheris.folders.owner";
  const row = (t: ThreadInfo, compact = false) => <Row t={t} current={current} split={split} unread={unread(t)} compact={compact} />;
  // The rail lives in the chat layout, so a click keeps its scroll; when the selected row is out of view (a palette
  // jump, a reload, the first load) bring it in, nearest edge, without moving a list that already shows it.
  const list = useRef<HTMLDivElement>(null);
  const loaded = threads != null;
  useEffect(() => {
    const row = list.current?.querySelector<HTMLElement>(".dk-row[aria-current='page']");
    const box = list.current?.getBoundingClientRect();
    if (!row || !box) return;
    const r = row.getBoundingClientRect();
    if (r.top < box.top || r.bottom > box.bottom) row.scrollIntoView({ block: "nearest" });
  }, [current, loaded, open]);
  if (!open) {
    return (
      <nav className="dk-rail dk-rail--compact" aria-label="Threads">
        <button type="button" className="dk-rail__mark" onClick={onToggle} title={`Show the sidebar (${mod}+B)`} aria-label="Show the sidebar"><Mark size={18} /></button>
        <div className="dk-rail__list" ref={list}>
          {main.map((t) => <Row key={t.id} t={t} current={current} split={split} unread={unread(t)} compact />)}
          <FolderTree roots={tree.roots} row={(t) => row(t, true)} itemKey={threadKey} storageKey={storageKey} open={openChain} compact />
          <div className="dk-rail__group">{stableOrder(tree.loose, threadKey).map(({ item: t, key, order }) => <div key={key} style={{ order }}><Row t={t} current={current} split={split} unread={unread(t)} compact /></div>)}</div>
        </div>
      </nav>
    );
  }
  return (
    <nav className="dk-rail" aria-label="Threads">
      <div className="dk-rail__head">
        <Mark size={18} />
        <span className="dk-rail__brand">Aetheris</span>
        <button type="button" className="dk-iconbtn ml-auto" onClick={onToggle} title={`Hide the sidebar (${mod}+B)`} aria-label="Hide the sidebar">«</button>
      </div>
      <button type="button" className="dk-jump" onClick={onPalette}>
        <span>Jump to…</span>
        <span className="dk-key">{mod}+K</span>
      </button>
      <div className="dk-rail__list" ref={list}>
        {top}
        {threads == null ? <p className="dk-rail__label">Loading…</p> : null}
        {mode.guest ? (
          <>
            {mode.guest.notice ? <p className="g-pending" role="status">{mode.guest.notice}</p> : null}
            {live.length ? <p className="dk-rail__label">Your agents · {live.length}</p> : null}
            <FolderTree roots={tree.roots} row={(t) => row(t)} itemKey={threadKey} storageKey={storageKey} open={openChain} />
            <div className="dk-rail__group">{stableOrder(tree.loose, threadKey).map(({ item: t, key, order }) => <div key={key} style={{ order }}><Row t={t} current={current} split={split} unread={unread(t)} compact={false} /></div>)}</div>
          </>
        ) : (
          <>
            {main.map((t) => <Row key={t.id} t={t} current={current} split={split} unread={unread(t)} compact={false} />)}
            {live.length > main.length ? <p className="dk-rail__label">Projects · {live.filter((x) => x.kind === "project").length}</p> : null}
            <FolderTree roots={tree.roots} row={(t) => row(t)} itemKey={threadKey} storageKey={storageKey} open={openChain} />
            <div className="dk-rail__group">{stableOrder(tree.loose, threadKey).map(({ item: t, key, order }) => <div key={key} style={{ order }}><Row t={t} current={current} split={split} unread={unread(t)} compact={false} /></div>)}</div>
          </>
        )}
        {archived.length ? (
          <details className="dk-rail__archived" open={archived.some((t) => t.id === current)}>
            <summary className="dk-rail__label">Archived · {archived.length}</summary>
            {archivedGroups(archived).map((g) => (
              <div key={g.key}>
                {g.label ? <p className="dk-rail__label">{g.label} · {g.items.length}</p> : null}
                <div className="dk-rail__group">{stableOrder(g.items, threadKey).map(({ item: t, key, order }) => <div key={key} style={{ order }}><Row t={t} current={current} split={split} unread={false} compact={false} /></div>)}</div>
              </div>
            ))}
          </details>
        ) : null}
      </div>
      <div className="dk-rail__foot">
        <Link className="dk-footlink" href={mode.settingsHref}><GearIcon /> {mode.guest ? `${mode.guest.me} · Settings` : "Settings"}</Link>
      </div>
    </nav>
  );
}
