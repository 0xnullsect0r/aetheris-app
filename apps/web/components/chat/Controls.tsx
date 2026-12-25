// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useEffect, useRef, useState } from "react";
import type { ThreadInfo } from "@/components/chat/useAetheris";
import type { Controls } from "@/components/chat/useControl";
import { PlayIcon, StopIcon } from "@/components/icons";
import { agentTitle, holdText, stopAllText, waitingText } from "@/lib/control";

/**
 * The owner's controls over Aetheris (lib/control.ts): the hold banner with Resume, "Stop Aetheris", "Stop all agents"
 * and "N messages waiting · Read now". Shared by the phone layout and the desktop workspace (`variant` picks the
 * button style). Nothing renders while the backend has no control routes (404).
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

/** "Stop Aetheris" and "Stop all agents (N)", each behind a confirmation. */
export function OwnerControls({ c, threads, variant, only }: { c: Controls | null; threads: ThreadInfo[] | null; variant: Variant; /** just Stop Aetheris (a thread header) */ only?: "hold" }) {
  const [dialog, setDialog] = useState<null | { kind: "hold" } | { kind: "all"; ids: string[] }>(null);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(null), 6000);
    return () => clearTimeout(t);
  }, [done]);
  if (!c?.available) return null;
  const held = !!c.state?.hold.active;
  const live = c.state?.agents.live ?? 0;
  const close = () => (setDialog(null), setErr(null));
  return (
    <div className={only ? "ctl-bar ctl-bar--inline" : "ctl-bar"} data-variant={variant} role="group" aria-label="Aetheris controls">
      {!held ? (
        <button type="button" className={`${btn(variant)} ctl-danger`} data-tone="danger" disabled={c.busy != null} onClick={() => setDialog({ kind: "hold" })} title="Put Aetheris on hold: it stops what it is doing and takes no new work until you resume it">
          <StopIcon /> Stop Aetheris
        </button>
      ) : null}
      {only ? null : <button type="button" className={`${btn(variant)} ctl-danger`} data-tone="danger" disabled={c.busy != null} title="End every running agent" onClick={async () => {
        setErr(null);
        const r = await c.previewStopAll();
        if (!r.ok) return setDone(r.error ?? "Couldn't ask which agents would stop.");
        setDialog({ kind: "all", ids: r.ids });
      }}>
        <StopIcon /> Stop all agents{live ? ` (${live})` : ""}
      </button>}
      {done ? <span className="ctl-bar__note" role="status">{done}</span> : null}
      {dialog?.kind === "hold" ? (
        <ConfirmDialog
          title="Stop Aetheris?"
          body={<p>Aetheris stops what it is doing now and takes no new work until you press Resume. To end running agents too, use Stop all agents.</p>}
          confirm="Stop Aetheris" reason busy={c.busy != null} error={err} onClose={close}
          onConfirm={async (reason) => {
            const r = await c.hold("stop", reason);
            if (r.ok) close();
            else setErr(r.error ?? "Couldn't stop Aetheris.");
          }}
        />
      ) : null}
      {dialog?.kind === "all" ? (
        <ConfirmDialog
          title={dialog.ids.length ? `Stop ${dialog.ids.length === 1 ? "1 agent" : `${dialog.ids.length} agents`}?` : "Stop all agents"}
          body={<>
            <p>{stopAllText(dialog.ids, (id) => agentTitle(threads, id))}</p>
            {dialog.ids.length ? <ul className="ctl-dialog__list">{dialog.ids.map((id) => <li key={id}>{agentTitle(threads, id) ?? id}</li>)}</ul> : null}
          </>}
          confirm={dialog.ids.length ? "Stop them" : "Close"} busy={c.busy != null} error={err} onClose={close}
          onConfirm={async () => {
            if (!dialog.ids.length) return close();
            const r = await c.stopAll();
            if (r.ok) {
              close();
              setDone(r.text || "Stopped.");
            } else setErr(r.error ?? "Couldn't stop the agents.");
          }}
        />
      ) : null}
    </div>
  );
}

/** "3 messages waiting · Read now" in the main conversation, and the newest live acknowledgement. */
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
  if (!waiting && !text) return null;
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
    </div>
  );
}
