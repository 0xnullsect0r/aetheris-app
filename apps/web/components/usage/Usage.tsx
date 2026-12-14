// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

/**
 * The weekly usage budget the brain paces (lib/usage.ts, docs/protocol.md "Usage"): a compact
 * widget (desktop: the status bar's bottom right; narrow screens: a chip in the list header), its
 * details panel with the owner's controls, the ordered priority-projects picker, and the first-run
 * question that asks for those priorities. Static: no animations, nothing ticks.
 */
import { useEffect, useRef, useState } from "react";
import type { ThreadInfo } from "@/components/chat/useAetheris";
import { barParts, LEVEL_WORD, moveItem, pct, priorityQuestionDue, projectKey, resetsText, toggleItem, usageSummary, type Usage, type UsageAction } from "@/lib/usage";

type Act = (a: UsageAction) => Promise<{ ok: boolean; status: number; data: Record<string, unknown> }>;
interface Project { key: string; title: string; archived: boolean }

export function projectsOf(threads: ThreadInfo[] | null): Project[] {
  return (threads ?? []).filter((t) => t.kind === "project").map((t) => ({ key: projectKey(t.id), title: t.title || projectKey(t.id), archived: !!t.archived }));
}

function Bar({ u }: { u: Usage }) {
  const { fill, pace } = barParts(u);
  return (
    <span className="ub" data-level={u.level} aria-hidden>
      <span className="ub__fill" style={{ width: `${fill}%` }} />
      {pace != null ? <span className="ub__pace" style={{ left: `${pace}%` }} /> : null}
    </span>
  );
}

/** The compact widget: one button. variant "bar" (desktop status bar) or "chip" (narrow list header). */
export function UsageWidget({ u, variant, open, onToggle }: { u: Usage; variant: "bar" | "chip"; open: boolean; onToggle: () => void }) {
  const r = resetsText(u.resets_at);
  return (
    <button type="button" className={`uw uw--${variant}`} data-level={u.level} aria-expanded={open} aria-haspopup="dialog" onClick={onToggle} title={usageSummary(u)} aria-label={`Weekly usage: ${usageSummary(u)}`}>
      <span className="uw__dot" aria-hidden />
      {variant === "bar" ? (
        <>
          <span className="uw__label">week</span>
          <span className="uw__pct">{u.known ? pct(u.used) : "–%"}</span>
          <Bar u={u} />
          {r ? <span className="uw__meta">resets {r}</span> : null}
          <span className="uw__meta">≤{u.max_running} {u.max_running === 1 ? "agent" : "agents"}</span>
          {u.queued ? <span className="uw__meta uw__meta--hot">{u.queued} queued</span> : null}
        </>
      ) : (
        <span className="uw__pct">{u.known ? pct(u.used) : "–%"}</span>
      )}
    </button>
  );
}

const HOURS = [2, 8, 24];

/** The details panel: reading, pace, cap, queue, overrides, and the owner's controls. */
export function UsagePanel({ u, threads, act, onClose, onPriorities, placement }: { u: Usage; threads: ThreadInfo[] | null; act: Act; onClose: () => void; onPriorities: () => void; placement: "corner" | "sheet" }) {
  const ref = useRef<HTMLDivElement>(null);
  const [setting, setSetting] = useState<string>("");
  const [ovProject, setOvProject] = useState("");
  const [ovHours, setOvHours] = useState(24);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const projects = projectsOf(threads).filter((p) => !p.archived);
  const titleOf = (k: string) => projectsOf(threads).find((p) => p.key === k)?.title ?? k;
  const now = Date.now() / 1000;
  const overrides = Object.entries(u.overrides ?? {}).filter(([, until]) => until > now);

  useEffect(() => {
    ref.current?.focus();
    const key = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), onClose());
    const click = (e: MouseEvent) => {
      const el = e.target as HTMLElement;
      if (ref.current && !ref.current.contains(el) && !el.closest(".uw")) onClose();
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener("mousedown", click);
    return () => (window.removeEventListener("keydown", key, true), window.removeEventListener("mousedown", click));
  }, [onClose]);

  const run = async (a: UsageAction) => {
    setBusy(true);
    setErr(null);
    const r = await act(a);
    setBusy(false);
    if (!r.ok) setErr(String(r.data.error ?? `failed (${r.status})`));
    return r.ok;
  };

  const r = resetsText(u.resets_at);
  return (
    <div className={`up up--${placement}`} role="dialog" aria-label="Weekly usage" ref={ref} tabIndex={-1} data-level={u.level}>
      <div className="up__head">
        <span className="up__title">Weekly usage</span>
        <button type="button" className="up__x" onClick={onClose} aria-label="Close">×</button>
      </div>
      <div className="up__big">
        <span className="up__pct">{u.known ? pct(u.used) : "–%"}</span>
        <span className="up__word"><span className="uw__dot" aria-hidden /> {u.known ? LEVEL_WORD[u.level] : "No reading yet"}</span>
      </div>
      <Bar u={u} />
      <dl className="up__facts">
        {u.budget != null ? <><dt>Pace</dt><dd>{pct(u.budget)} by now</dd></> : null}
        {r ? <><dt>Resets</dt><dd>{r}</dd></> : null}
        {u.fable != null ? <><dt>Fable</dt><dd>{pct(u.fable)}</dd></> : null}
        <dt>Agents</dt><dd>up to {u.max_running} at once</dd>
        {u.source ? <><dt>Source</dt><dd>{u.source === "owner" ? "your figure" : u.source === "claude" ? "Claude usage" : u.source}</dd></> : null}
      </dl>
      {u.error ? <p className="up__note up__note--err">Last read failed: {u.error}</p> : null}
      {u.non_priority === "pause" ? <p className="up__note up__note--level">Only priority projects run until the level is back to green.</p> : null}
      {u.budget_paused?.length ? <p className="up__note">Paused for the budget: <span className="up__strong">{u.budget_paused.map(titleOf).join(", ")}</span></p> : null}

      {u.queue?.length ? (
        <section className="up__sec">
          <div className="up__row"><span className="up__label">Queued · {u.queue.length}</span><button type="button" className="up__link" disabled={busy} onClick={() => void run({ action: "clear-queue" })}>Clear queue</button></div>
          <ul className="up__list">{u.queue.map((q, i) => <li key={i}><span className="up__strong">{q.project ? titleOf(q.project) : q.kind}</span>{q.why ? ` · ${q.why}` : ""}</li>)}</ul>
        </section>
      ) : null}

      <section className="up__sec">
        <div className="up__row"><span className="up__label">Priority projects</span><button type="button" className="up__link" onClick={onPriorities}>{u.priority_projects?.length ? "Edit" : "Choose"}</button></div>
        {u.priority_projects?.length ? <ol className="up__list up__list--num">{u.priority_projects.map((k) => <li key={k}>{titleOf(k)}</li>)}</ol> : <p className="up__note">None yet. Priority projects keep working when the budget runs low.</p>}
      </section>

      <section className="up__sec">
        <span className="up__label">Overrides</span>
        {overrides.length ? (
          <ul className="up__list">{overrides.map(([k, until]) => (
            <li key={k} className="up__row"><span><span className="up__strong">{titleOf(k)}</span> until {new Date(until * 1000).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}</span><button type="button" className="up__link" disabled={busy} onClick={() => void run({ action: "clear-override", project: k })}>Remove</button></li>
          ))}</ul>
        ) : null}
        <form className="up__form" onSubmit={(e) => { e.preventDefault(); if (ovProject) void run({ action: "override", project: ovProject, hours: ovHours }).then((ok) => ok && setOvProject("")); }}>
          <select aria-label="Project to override" value={ovProject} onChange={(e) => setOvProject(e.target.value)}>
            <option value="">Override a project…</option>
            {projects.map((p) => <option key={p.key} value={p.key}>{p.title}</option>)}
          </select>
          <select aria-label="For how long" value={ovHours} onChange={(e) => setOvHours(Number(e.target.value))}>
            {HOURS.map((h) => <option key={h} value={h}>{h} h</option>)}
          </select>
          <button type="submit" className="up__btn" disabled={busy || !ovProject}>Override</button>
        </form>
      </section>

      <section className="up__sec">
        <span className="up__label">Correct the reading</span>
        <form className="up__form" onSubmit={(e) => { e.preventDefault(); const n = Number(setting); if (setting !== "" && n >= 0 && n <= 100) void run({ action: "set", percent: n }).then((ok) => ok && setSetting("")); else setErr("Enter 0 to 100."); }}>
          <input aria-label="Week usage, percent" inputMode="decimal" placeholder="Week used, %" value={setting} onChange={(e) => setSetting(e.target.value)} />
          <button type="submit" className="up__btn" disabled={busy}>Set</button>
          <button type="button" className="up__btn" disabled={busy} onClick={() => void run({ action: "refresh" })}>Refresh</button>
        </form>
      </section>
      {err ? <p className="up__note up__note--err" role="alert">{err}</p> : null}
    </div>
  );
}

/** The ordered priority picker: chosen projects on top in order (move up/down), the rest below. */
export function PriorityPicker({ u, threads, act, onClose, first }: { u: Usage; threads: ThreadInfo[] | null; act: Act; onClose: () => void; first?: boolean }) {
  const all = projectsOf(threads);
  const [order, setOrder] = useState<string[]>(() => u.priority_projects ?? []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const titleOf = (k: string) => all.find((p) => p.key === k)?.title ?? k;
  const rest = all.filter((p) => !order.includes(p.key)).sort((a, b) => Number(a.archived) - Number(b.archived));
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const key = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), onClose());
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [onClose]);
  const save = async () => {
    setBusy(true);
    const r = await act({ action: "priorities", projects: order });
    setBusy(false);
    if (r.ok) onClose();
    else setErr(String(r.data.error ?? `failed (${r.status})`));
  };
  return (
    <div className="pp-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="pp" role="dialog" aria-modal="true" aria-label="Priority projects" ref={ref} tabIndex={-1}>
        <p className="pp__title">{first ? "Which projects matter most?" : "Priority projects"}</p>
        <p className="pp__lead">Priority projects keep working when the weekly budget runs low, in this order. The rest wait their turn.</p>
        {order.length ? (
          <ol className="pp__list">
            {order.map((k, i) => (
              <li key={k} className="pp__item" data-on>
                <label><input type="checkbox" checked onChange={() => setOrder(toggleItem(order, k))} /> <span className="pp__n">{i + 1}</span> {titleOf(k)}</label>
                <span className="pp__moves">
                  <button type="button" aria-label={`Move ${titleOf(k)} up`} disabled={i === 0} onClick={() => setOrder(moveItem(order, k, -1))}>↑</button>
                  <button type="button" aria-label={`Move ${titleOf(k)} down`} disabled={i === order.length - 1} onClick={() => setOrder(moveItem(order, k, 1))}>↓</button>
                </span>
              </li>
            ))}
          </ol>
        ) : <p className="pp__empty">None chosen.</p>}
        {rest.length ? (
          <ul className="pp__list pp__list--rest">
            {rest.map((p) => (
              <li key={p.key} className="pp__item" data-archived={p.archived || undefined}>
                <label><input type="checkbox" checked={false} onChange={() => setOrder(toggleItem(order, p.key))} /> {p.title}{p.archived ? <span className="pp__dim"> · archived</span> : null}</label>
              </li>
            ))}
          </ul>
        ) : null}
        {err ? <p className="up__note up__note--err" role="alert">{err}</p> : null}
        <div className="pp__actions">
          <button type="button" className="up__btn" onClick={onClose}>{first ? "Not now" : "Cancel"}</button>
          <button type="button" className="up__btn up__btn--primary" disabled={busy} onClick={() => void save()}>{first && !order.length ? "No priorities" : "Save"}</button>
        </div>
      </div>
    </div>
  );
}

const SNOOZE_KEY = "aetheris.priorityAsk.snoozedUntil";

/** The first-run question, once per instance: a card until the owner chooses (or snoozes a week). */
export function PriorityPrompt({ u, onChoose }: { u: Usage | null; onChoose: () => void }) {
  const [snoozed, setSnoozed] = useState<number>(() => (typeof localStorage === "undefined" ? 0 : Number(localStorage.getItem(SNOOZE_KEY) || 0)));
  if (!priorityQuestionDue(u, snoozed)) return null;
  const later = () => {
    const until = Date.now() + 7 * 86400_000;
    localStorage.setItem(SNOOZE_KEY, String(until));
    setSnoozed(until);
  };
  return (
    <div className="ppq" role="region" aria-label="Priority projects">
      <p className="ppq__title">Which projects matter most?</p>
      <p className="ppq__text">When the weekly budget runs low, priority projects keep working and the rest wait.</p>
      <div className="ppq__actions">
        <button type="button" className="up__btn up__btn--primary" onClick={onChoose}>Choose</button>
        <button type="button" className="up__btn" onClick={later}>Not now</button>
      </div>
    </div>
  );
}
