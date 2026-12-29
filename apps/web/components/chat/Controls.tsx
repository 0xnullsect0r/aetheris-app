// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ThreadInfo } from "@/components/chat/useAetheris";
import { useControls, type Controls } from "@/components/chat/useControl";
import { StatusTag } from "@/components/chat/StatusTag";
import { PlayIcon, StopIcon } from "@/components/icons";
import { holdText, runningAgents, statusText, stopAllText, stoppable, waitingText } from "@/lib/control";

/**
 * The owner's controls over Aetheris (lib/control.ts): the hold banner with Resume, "Stop Aetheris", "Stop all agents"
 * and "N messages waiting · Read now". The phone layout puts the stops in its list and the main thread's header; the
 * desktop workspace puts them in the inspector's Thread tab (OwnerPanel for Aetheris, AgentStop for an agent).
 * Nothing renders while the backend has no control routes (404).
 */
type Variant = "phone" | "desk";
const btn = (v: Variant) => (v === "desk" ? "dk-btn" : "icon-btn");

/** A confirmation with an optional reason field; Esc or the backdrop cancels. */
export function ConfirmDialog({ title, body, confirm, reason, busy, error, onConfirm, onClose }: {
  title: string; body: React.ReactNode; confirm: string; reason?: boolean; busy?: boolean; error?: string | null;
  onConfirm: (reason: string) => void; onClose: () => void;
}) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [onClose]);
  return (
    <div className="pp-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="pp ctl-dialog" role="alertdialog" aria-modal="true" aria-label={title} ref={ref} tabIndex={-1}>
        <p className="pp__title">{title}</p>
        <div className="pp__lead">{body}</div>
        {reason ? (
          <label className="ctl-dialog__reason">
            <span className="eyebrow">Reason (optional)</span>
            <input value={text} onChange={(e) => setText(e.target.value)} maxLength={200} placeholder="e.g. it's looping" onKeyDown={(e) => e.key === "Enter" && !busy && onConfirm(text)} />
          </label>
        ) : null}
        {error ? <p className="up__note up__note--err" role="alert">{error}</p> : null}
        <div className="pp__actions">
          <button type="button" className="up__btn" onClick={onClose}>Cancel</button>
          <button type="button" className="up__btn ctl-danger" disabled={busy} onClick={() => onConfirm(text)}>{busy ? "Working…" : confirm}</button>
        </div>
      </div>
    </div>
  );
}

/** "Aetheris is on hold — <reason>" with Resume, while the hold is on. */
export function HoldBanner({ c, variant }: { c: Controls | null; variant: Variant }) {
  const [err, setErr] = useState<string | null>(null);
  if (!c?.available || !c.state?.hold.active) return null;
  return (
    <div className="ctl-hold" role="alert" data-variant={variant}>
      <span className="ctl-hold__dot" aria-hidden />
      <span className="ctl-hold__text">{holdText(c.state.hold)}{c.state.hold.by ? <span className="ctl-hold__by"> · by {c.state.hold.by}</span> : null}</span>
      <button type="button" className={`${btn(variant)} ctl-hold__btn`} disabled={c.busy != null} onClick={async () => {
        setErr(null);
        const r = await c.hold("resume");
        if (!r.ok) setErr(r.error ?? "Couldn't resume.");
      }}><PlayIcon /> Resume</button>
      {err ? <span className="ctl-hold__err" role="status">{err}</span> : null}
    </div>
  );
}

/** A result line that fades after a few seconds. */
/** The result note. A stop's result is the control service's honest text and can be long: it stays 20 s; with
 * sticky (a failure, a retry in progress) it stays until the next action (it was gone after 6 s, so a Stop that
 * didn't work looked like nothing happened). */
function useNote(): [string | null, (s: string | null, sticky?: boolean) => void] {
  const [note, setNoteRaw] = useState<{ text: string; sticky: boolean } | null>(null);
  useEffect(() => {
    if (!note || note.sticky) return;
    const t = setTimeout(() => setNoteRaw(null), 20_000);
    return () => clearTimeout(t);
  }, [note]);
  const set = useCallback((s: string | null, sticky = false) => setNoteRaw(s ? { text: s, sticky } : null), []);
  return [note?.text ?? null, set];
}

/**
 * Stop Aetheris (at once: a hard kill of its running turn, nothing more to confirm; it starts fresh on the owner's
 * next message) and Stop all agents (behind a confirmation listing the running agents, then `confirm: true`).
 */
function useOwnerActions(c: Controls | null, threads: ThreadInfo[] | null) {
  const [asking, setAsking] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useNote();
  // whether the note reports a failure (the control service's ok: false, a 503, unreachable): shown in the danger tone
  const [failed, setFailed] = useState(false);
  const agents = runningAgents(threads);
  const live = Math.max(agents.length, c?.state?.agents.live ?? 0);
  const close = () => (setAsking(false), setErr(null));
  const stopAetheris = async () => {
    if (!c) return;
    setNote("Stopping…", true);
    setFailed(false);
    const r = await c.hold("stop", undefined, (t) => (setFailed(true), setNote(t, true)));
    setFailed(!r.ok);
    setNote(r.ok ? r.text ?? "Stopped." : r.error ?? "Couldn't stop Aetheris.", !r.ok);
  };
  const resume = async () => {
    if (!c) return;
    const r = await c.hold("resume");
    setFailed(!r.ok);
    setNote(r.ok ? r.text || "Resumed." : r.error ?? "Couldn't resume.", !r.ok);
  };
  const askStopAll = () => (setNote(null), setErr(null), setAsking(true));
  const dialog = asking && c ? (
    <ConfirmDialog
      title={agents.length ? `Stop ${agents.length === 1 ? "1 agent" : `${agents.length} agents`}?` : "Stop all agents?"}
      body={<>
        <p>{agents.length ? stopAllText(agents.map((t) => t.id), (id) => agents.find((t) => t.id === id)?.title) : "No agent shows as running here; the server stops any it still has."}</p>
        {agents.length ? <ul className="ctl-dialog__list">{agents.map((t) => <li key={t.id}>{t.title} <StatusTag t={t} /></li>)}</ul> : null}
      </>}
      confirm="Stop them" busy={c.busy != null} error={err} onClose={close}
      onConfirm={async () => {
        const r = await c.stopAll((t) => setErr(t));
        if (r.ok) {
          close();
          setFailed(false);
          setNote(r.text || "Stopped.");
        } else setErr(r.error ?? "Couldn't stop the agents.");
      }}
    />
  ) : null;
  return { live, agents, note, failed, stopAetheris, resume, askStopAll, dialog };
}

const STOP_TITLE = "Kill Aetheris's current turn now (its tool calls too). Agents keep running; your next message starts it fresh.";

/** The phone layout's "Stop Aetheris" and "Stop all agents (N)" (the list, and the main thread's header). */
export function OwnerControls({ c, threads, variant, only, noteTarget }: { c: Controls | null; threads: ThreadInfo[] | null; variant: Variant; /** just Stop Aetheris (a thread header) */ only?: "hold"; /** where the result goes instead (below a header: the control service's honest text can be long) */ noteTarget?: HTMLElement | null }) {
  const a = useOwnerActions(c, threads);
  if (!c?.available) return null;
  const note = a.note ? <span className="ctl-bar__note" role="status" data-tone={a.failed ? "err" : undefined}>{a.note}</span> : null;
  return (
    <div className={only ? "ctl-bar ctl-bar--inline" : "ctl-bar"} data-variant={variant} role="group" aria-label="Aetheris controls">
      <button type="button" className={`${btn(variant)} ctl-danger`} data-tone="danger" disabled={c.busy != null} onClick={a.stopAetheris} title={STOP_TITLE}>
        <StopIcon /> Stop Aetheris
      </button>
      {only ? null : <button type="button" className={`${btn(variant)} ctl-danger`} data-tone="danger" disabled={c.busy != null} title="End every running agent" onClick={a.askStopAll}>
        <StopIcon /> Stop all agents{a.live ? ` (${a.live})` : ""}
      </button>}
      {note && noteTarget ? createPortal(note, noteTarget) : only ? null : note}
      {a.dialog}
    </div>
  );
}

/**
 * The phone layout's three-dot menu with Stop Aetheris and Stop all agents (Ari, 12-28: not in the top bar). The
 * result note shows below the bar (or in `noteTarget`); the confirm dialog and the retries are the same as anywhere.
 */
export function OwnerMenu({ c, threads, noteTarget }: { c: Controls | null; threads: ThreadInfo[] | null; noteTarget?: HTMLElement | null }) {
  const a = useOwnerActions(c, threads);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => (document.removeEventListener("pointerdown", away), document.removeEventListener("keydown", esc));
  }, [open]);
  if (!c?.available) return null;
  const note = a.note ? <span className="ctl-bar__note" role="status" data-tone={a.failed ? "err" : undefined}>{a.note}</span> : null;
  const pick = (f: () => void) => () => (setOpen(false), f());
  return (
    <div className="ctl-menu" ref={box}>
      <button type="button" className="icon-btn" aria-haspopup="menu" aria-expanded={open} aria-label="More" title="More" onClick={() => setOpen((o) => !o)}>⋯</button>
      {open ? (
        <div className="ctl-menu__list" role="menu">
          <button type="button" role="menuitem" className="ctl-danger" data-tone="danger" disabled={c.busy != null} onClick={pick(a.stopAetheris)} title={STOP_TITLE}><StopIcon /> Stop Aetheris</button>
          <button type="button" role="menuitem" className="ctl-danger" data-tone="danger" disabled={c.busy != null} onClick={pick(a.askStopAll)} title="End every running agent"><StopIcon /> Stop all agents{a.live ? ` (${a.live})` : ""}</button>
        </div>
      ) : null}
      {note ? (noteTarget ? createPortal(note, noteTarget) : <div className="ctl-menu__note">{note}</div>) : null}
      {a.dialog}
    </div>
  );
}

/** The desktop inspector's Aetheris section (the main thread's Thread tab): its state, Stop Aetheris, Stop all agents. */
export function OwnerPanel({ threads }: { threads: ThreadInfo[] | null }) {
  const c = useControls();
  const a = useOwnerActions(c, threads);
  if (!c?.available) return null;
  const s = c.state;
  const held = !!s?.hold.active;
  const status = held ? "on hold" : s?.main.busy ? "working" : "idle";
  return (
    <div className="dk-sec ctl-panel" role="group" aria-label="Aetheris controls">
      <div className="dk-sec__head"><span>Controls</span><span className="ctl-panel__state" data-state={held ? "held" : s?.main.busy ? "running" : "idle"}>{status}</span></div>
      <dl className="dk-kv">
        {s?.main.busy && s.main.activity ? <KV k="Doing">{s.main.activity}</KV> : null}
        {held ? <KV k="Hold">{s?.hold.reason || "on"}{s?.hold.by ? <span className="dk-dim"> · by {s.hold.by}</span> : null}</KV> : null}
        <KV k="Agents">{a.live} running{s?.agents.cap ? <span className="dk-dim"> · cap {s.agents.cap}</span> : null}</KV>
        {s?.main.pending ? <KV k="Waiting">{waitingText(s)}</KV> : null}
      </dl>
      <div className="ctl-panel__act">
        <button type="button" className="dk-btn ctl-danger ctl-panel__btn" data-tone="danger" disabled={c.busy != null} onClick={a.stopAetheris} title={STOP_TITLE}>
          <StopIcon /> {c.busy === "hold:stop" ? "Stopping…" : "Stop Aetheris"}
        </button>
        <p className="ctl-panel__hint">Kills the current turn. Agents keep running; your next message starts it fresh.</p>
      </div>
      {held ? (
        <div className="ctl-panel__act">
          <button type="button" className="dk-btn ctl-panel__btn" disabled={c.busy != null} onClick={a.resume}><PlayIcon /> Resume</button>
          <p className="ctl-panel__hint">Clear the hold now instead of on your next message.</p>
        </div>
      ) : null}
      <div className="ctl-panel__act">
        <button type="button" className="dk-btn ctl-danger ctl-panel__btn" data-tone="danger" disabled={c.busy != null} onClick={a.askStopAll} title="End every running agent (asks first)">
          <StopIcon /> {c.busy === "stop-agents" ? "Stopping…" : `Stop all agents${a.live ? ` (${a.live})` : ""}`}
        </button>
        <p className="ctl-panel__hint">{a.live ? "Ends every running agent. Asks first." : "None shows as running here; the server still sweeps every host. Asks first."}</p>
      </div>
      {a.note ? <p className="ctl-panel__note" role="status" data-tone={a.failed ? "err" : undefined}>{a.note}</p> : null}
      {a.dialog}
    </div>
  );
}

/** The inspector's "Stop agent" for a project thread: its live state and a hard kill (POST threads/{id}/control stop). */
export function AgentStop({ info, onStop }: { info: ThreadInfo; onStop: () => Promise<{ ok: boolean; text?: string; error?: string } | void> }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useNote();
  const live = stoppable(info.worker);
  return (
    <div className="dk-sec ctl-panel" role="group" aria-label={`Stop ${info.title}`}>
      <div className="dk-sec__head"><span>Agent</span></div>
      <div className="ctl-panel__act">
        <button type="button" className="dk-btn ctl-danger ctl-panel__btn" data-tone="danger" disabled={busy || !live} title={`Kill ${info.title}'s process now`} onClick={async () => {
          setBusy(true);
          setNote(null);
          const r = await onStop();
          setBusy(false);
          if (r) setNote(r.ok ? r.text || "Stopped." : r.error ?? "That didn't work.");
        }}>
          <StopIcon /> {busy ? "Stopping…" : "Stop agent"}
        </button>
        <p className="ctl-panel__hint">{live ? "Kills its process tree now. A new message resumes it." : "Nothing to stop: a message here starts it."}</p>
      </div>
      {note ? <p className="ctl-panel__note" role="status">{note}</p> : null}
    </div>
  );
}

function KV({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <>
      <dt>{k}</dt>
      <dd>{children}</dd>
    </>
  );
}

/**
 * "3 messages waiting · Read now" in the main conversation, the newest live acknowledgement, and the brain's
 * "Still working on: …" line (control.status; background lanes quieter, below).
 */
export function InboxBar({ c, variant }: { c: Controls | null; variant: Variant }) {
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 6000);
    return () => clearTimeout(t);
  }, [note]);
  if (!c?.available) return null;
  const waiting = waitingText(c.state);
  const text = c.ack ?? note;
  const working = statusText(c.state);
  if (!waiting && !text && !working.main && !working.background.length) return null;
  return (
    <div className="ctl-inbox" data-variant={variant} role="status">
      {waiting ? (
        <>
          <span className="ctl-inbox__text">{waiting}{c.state?.main.busy ? " · Aetheris is busy" : ""}</span>
          <button type="button" className={`${btn(variant)} ctl-inbox__btn`} disabled={c.busy != null} title="Interrupt what Aetheris is doing and answer every waiting message now" onClick={async () => {
            const r = await c.readNow();
            setNote(r.ok ? r.text || "Reading them now." : r.error ?? "That didn't work.");
          }}>Read now</button>
        </>
      ) : null}
      {text ? <span className="ctl-inbox__ack">{text}</span> : null}
      {working.main ? <span className="ctl-inbox__working">{working.main}</span> : null}
      {working.background.map((t, i) => <span key={i} className="ctl-inbox__working" data-quiet>{t}</span>)}
    </div>
  );
}
