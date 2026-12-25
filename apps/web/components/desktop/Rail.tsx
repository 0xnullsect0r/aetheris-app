// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { ago, plain, stateWord, threadState } from "@/components/chat/ChatApp";
import type { ThreadInfo } from "@/components/chat/useAetheris";
import { modKey } from "@/components/desktop/context";
import { GearIcon } from "@/components/icons";
import { Mark } from "@/components/Mark";
import { rowLine } from "@/lib/worker-status";
import { groupedProjects } from "@/lib/group-tree";
import { GroupTree } from "@/components/chat/GroupTree";
import { useMode } from "@/components/desktop/mode";

function Row({ t, current, split, unread, compact, label }: { t: ThreadInfo; current: string; split: string | null; unread: boolean; compact: boolean; label?: string }) {
  const mode = useMode();
  const href = mode.href;
  const st = threadState(t);
  const line = st === "running" || st === "background" ? rowLine(t.worker, Date.now() / 1000) : null;
  const name = label ?? (t.kind === "main" ? "Aetheris" : t.title);
  const here = current === t.id ? "page" : undefined;
  if (compact) {
    return (
      <Link className="dk-row dk-row--compact" href={href(t.id)} aria-current={here} title={`${name}${st && st !== "none" ? ` · ${stateWord(st)}` : ""}`} aria-label={name}>
        <span className="dk-dot" data-state={t.kind === "main" ? "main" : st} aria-hidden />
        <span className="dk-row__mono">{name.slice(0, 2)}</span>
        {t.pending_questions ? <span className="dk-row__q" aria-label={`${t.pending_questions} open questions`}>?</span> : unread ? <span className="dk-row__unread" aria-label="Unread" /> : null}
      </Link>
    );
  }
  const row = (
    <Link className="dk-row" href={href(t.id)} aria-current={here} data-split={split === t.id || undefined} data-unread={unread || undefined} data-archived={t.archived || undefined}>
      <span className="dk-dot" data-state={t.kind === "main" ? "main" : st} aria-hidden title={st && st !== "none" ? stateWord(st) : undefined} />
      <span className="dk-row__name">{name}</span>
      <span className="dk-row__right">
        {t.pending_questions ? <span className="dk-row__badge" aria-label={`${t.pending_questions} open questions`}>{t.pending_questions}?</span> : null}
        {unread ? <span className="dk-row__unread" aria-label="Unread" /> : null}
        <span className="dk-row__time">{t.last ? ago(t.last.ts) : ""}</span>
      </span>
      <span className="dk-row__line" data-state={line ? st : undefined}>
        {line ?? (st && st !== "none" && t.kind !== "main" && !t.archived ? `${stateWord(st)}${t.last?.preview ? ` · ${plain(t.last.preview)}` : ""}` : t.last?.preview ? plain(t.last.preview) : "")}
      </span>
    </Link>
  );
  // a running agent's Stop lives in the inspector's Thread tab and the pane header, not on the row
  return row;
}

/** The left rail: main, the projects with live state, archived ones folded away. */
export function Rail({ threads, current, split, unread, open, onToggle, onPalette, top }: { threads: ThreadInfo[] | null; current: string; split: string | null; unread: (t: ThreadInfo) => boolean; open: boolean; onToggle: () => void; onPalette: () => void; top?: React.ReactNode }) {
  // Groups (docs/groups.md): a tree, each group's agents under it and out of the flat list; subgroups nested.
  const mode = useMode();
  const rooms = threads?.filter((t) => t.kind === "group") ?? [];
  // a guest's tree is their groups; each agent row is their own conversation with it (`<gid>/<project>`)
  const tree = mode.guest ? mode.guest.groups : rooms.map((t) => ({ id: t.id.slice(6), name: t.title, parent_id: t.group?.parent_id ?? null, agents: t.group?.agents ?? [] }));
  const grouped = groupedProjects(tree);
  const inGroup = (t: ThreadInfo) => t.kind === "project" && !!t.project && grouped.has(t.project);
  const byProject = new Map((threads ?? []).filter((t) => t.kind === "project" && t.project).map((t) => [t.project!, t]));
  const byId = new Map((threads ?? []).map((t) => [t.id, t]));
  const agentThread = (gid: string, p: string) => (mode.guest ? byId.get(`${gid}/${p}`) : byProject.get(p));
  const live = mode.guest ? [] : threads?.filter((t) => !t.archived && t.kind !== "group" && !inGroup(t)) ?? [];
  const archived = mode.guest ? [] : threads?.filter((t) => t.archived && !inGroup(t)) ?? [];
  const mod = modKey();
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
          {(mode.guest ? (threads ?? []) : [...live, ...[...grouped].map((p) => byProject.get(p)).filter((t): t is ThreadInfo => !!t && !t.archived)]).map((t) => <Row key={t.id} t={t} current={current} split={split} unread={unread(t)} compact />)}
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
        {live.map((t, i) => (
          <div key={t.id}>
            {i === 1 ? <p className="dk-rail__label">Projects · {live.filter((x) => x.kind === "project").length}</p> : null}
            <Row t={t} current={current} split={split} unread={unread(t)} compact={false} />
          </div>
        ))}
        {tree.length ? <p className="dk-rail__label">Groups · {tree.length}</p> : null}
        <GroupTree
          groups={tree}
          label="dk-rail__label g-tree__head"
          room={(g) => {
            // the group's shared room (`group:<gid>`; a guest's: `<gid>`), before its agents
            const t = byId.get(mode.guest ? g.id : `group:${g.id}`);
            return t ? <Row t={t} current={current} split={split} unread={unread(t)} compact={false} label={`${g.name} room`} /> : null;
          }}
          empty={<p className="g-tree__empty">no agents yet</p>}
          agent={(g, p) => {
            const t = agentThread(g.id, p);
            return t ? <Row t={t} current={current} split={split} unread={unread(t)} compact={false} /> : (
              <span className="dk-row" data-archived aria-disabled><span className="dk-dot" aria-hidden /><span className="dk-row__name">{p}</span><span className="dk-row__line">not set up yet</span></span>
            );
          }}
        />
        {archived.length ? (
          <details className="dk-rail__archived" open={archived.some((t) => t.id === current)}>
            <summary className="dk-rail__label">Archived · {archived.length}</summary>
            {archived.map((t) => <Row key={t.id} t={t} current={current} split={split} unread={false} compact={false} />)}
          </details>
        ) : null}
      </div>
      <div className="dk-rail__foot">
        <Link className="dk-footlink" href={mode.settingsHref}><GearIcon /> {mode.guest ? `${mode.guest.me} · Settings` : "Settings"}</Link>
      </div>
    </nav>
  );
}
