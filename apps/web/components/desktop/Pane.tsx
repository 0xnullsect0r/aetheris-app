// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { groupRepeats, itemTs, sysText } from "@/lib/workspace";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { stateWord, threadState, type ReceiptActions } from "@/components/chat/ChatApp";
import type { ThreadInfo } from "@/components/chat/useAetheris";
import type { App, PaneHandle } from "@/components/desktop/context";
import { Prompt, type PromptHandle } from "@/components/desktop/Prompt";
import { SpinnerLine, TranscriptItem } from "@/components/desktop/Transcript";
import { InterruptIcon, StopIcon, XIcon } from "@/components/icons";
import { HoldBanner, InboxBar } from "@/components/chat/Controls";
import { useControls } from "@/components/chat/useControl";
import { useWorkspace } from "@/components/desktop/context";
import { computeReceipts, entriesOf } from "@/lib/receipts";
import type { AeEvent } from "@/lib/timeline";
import { useSettledState } from "@/components/chat/useSettled";
import { settleTurns } from "@/lib/stale-turns";
import { backgroundFooter, isWorking, needsLiveRow, plainActivity } from "@/lib/worker-status";
import { openQuestions } from "@/lib/workspace";

export const titleOf = (t: ThreadInfo | null | undefined) => (!t ? "…" : t.kind === "main" ? "Aetheris" : t.title);

/** Whether a thread can be interrupted right now: a project whose worker or a turn is running. */
export function interruptible(info: ThreadInfo | null | undefined, app: App): boolean {
  if (!info || info.kind !== "project" || info.archived) return false;
  const st = settleTurns(app.states[info.id], info.worker?.state, Date.now() / 1000);
  const open = !!st && Object.values(st.turns).some((t) => !t.end);
  return info.worker?.state === "running" || open;
}

interface PaneProps {
  id: string;
  info: ThreadInfo | null;
  app: App;
  active: boolean;
  /** In a split: this pane can be closed. */
  onClose?: () => void;
  onFocus: () => void;
  onCommand: (thread: string, name: string, arg: string) => void;
  /** The workspace's top-right corner, when this pane's header holds it (the inspector is hidden). */
  corner?: ReactNode;
}

/** One thread in the workspace: a slim header, the transcript, the prompt box. */
export const Pane = forwardRef<PaneHandle, PaneProps>(function Pane({ id, info, app, active, onClose, onFocus, onCommand, corner }, ref) {
  const state = useSettledState(app.states[id], info);
  const scroller = useRef<HTMLDivElement>(null);
  const prompt = useRef<PromptHandle>(null);
  const atBottom = useRef(true);
  const prevHeight = useRef(0);
  const project = info?.kind === "project";
  // a guest's conversation with an agent (docs/groups.md): kind "agent", its title is who answers
  const agentChat = info?.kind === "agent";
  const who = agentChat ? info.title : project ? (info?.worker ? `${info.worker.kind} ${info.worker.id}` : "Worker") : "Aetheris";
  const items = state?.items ?? [];
  const controls = useControls();
  const ws = useWorkspace();

  useEffect(() => {
    void app.ensureLoaded(id);
  }, [id, app.ensureLoaded]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pinned to the bottom while new content arrives, unless the owner scrolled up.
  const last = items.at(-1);
  const signature = `${items.length}:${last?.key ?? ""}:${last?.type === "turn" ? `${last.turn.steps.length}:${last.turn.steps.filter((s) => s.type === "tool" && s.result).length}:${last.turn.liveText.length}:${last.turn.liveThinking.length}:${last.messages.length}:${!!last.turn.end}` : ""}:${info?.worker?.state ?? ""}`;
  const lastSig = useRef("");
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const changed = signature !== lastSig.current;
    lastSig.current = signature;
    if (atBottom.current && changed) el.scrollTop = el.scrollHeight;
    else if (prevHeight.current && el.scrollHeight > prevHeight.current && el.scrollTop < 200) el.scrollTop += el.scrollHeight - prevHeight.current;
    prevHeight.current = el.scrollHeight;
  });
  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (el.scrollTop < 120 && state?.more) void app.loadOlder(id);
  }, [app, id, state?.more]);

  // Voice replies (a setting, off by default), as on the phone layout.
  const voice = !!app.settings?.voiceReplies;
  useEffect(() => {
    if (!voice || !active) return;
    return app.subscribe((e: AeEvent) => {
      if (e.thread !== id || e.kind !== "message" || e.data.role !== "assistant") return;
      void fetch("/api/a/tts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: String(e.data.text ?? "").slice(0, 4000) }) })
        .then((r) => (r.ok ? r.blob() : null))
        .then((b) => b && void new Audio(URL.createObjectURL(b)).play().catch(() => undefined));
    });
  }, [voice, active, app, id]);

  // Receipts recompute from timestamps; the timer only wakes the pane when one is due to change.
  const [, setWake] = useState(0);
  const rc = computeReceipts(entriesOf(items), { project, workerBusy: isWorking(info?.worker?.state), now: Date.now() / 1000 });
  const byKey = new Map(rc.receipts.map((r) => [r.key, r]));
  useEffect(() => {
    const wake = () => setWake((n) => n + 1);
    document.addEventListener("visibilitychange", wake);
    const t = rc.nextAt != null ? setTimeout(wake, Math.max(0, rc.nextAt * 1000 - Date.now()) + 250) : null;
    return () => {
      document.removeEventListener("visibilitychange", wake);
      if (t) clearTimeout(t);
    };
  }, [rc.nextAt]);
  const act: ReceiptActions = {
    retry: (cid) => void app.retry(id, cid),
    resend: (key) => {
      atBottom.current = true;
      void app.resend(id, key);
    },
    ask: project ? (text) => void app.askAetheris(info?.title ?? "the project", text) : undefined,
  };

  const running = !!state && Object.values(state.turns).some((t) => !t.end);
  const badge = info ? threadState(info) : "";
  const liveRow = project && !!state && needsLiveRow(info?.worker, running);
  const footer = project && !!state && badge === "background" ? backgroundFooter(info?.worker, Date.now() / 1000) : null;
  const canInt = interruptible(info, app);
  const open = openQuestions(items);
  const newestOpen = open.at(-1) ?? null;
  // A number key selects an option of the newest open question; Enter (or the same number) sends it.
  const [chosen, setChosen] = useState<{ qid: string; n: number } | null>(null);
  const [since] = useState(() => Date.now() / 1000);

  useImperativeHandle(ref, () => ({
    focusPrompt: () => prompt.current?.focus(),
    promptText: () => prompt.current?.text() ?? "",
    promptFocused: () => !!prompt.current?.focused(),
    armEsc: () => prompt.current?.armEsc(),
    scroll: (where) => {
      const el = scroller.current;
      if (!el) return;
      if (where === "top") el.scrollTo({ top: 0 });
      else if (where === "bottom") el.scrollTo({ top: el.scrollHeight });
      else el.scrollBy({ top: (where === "up" ? -1 : 1) * el.clientHeight * 0.8 });
    },
    pick: (n) => {
      const q = newestOpen;
      if (!q || n < 1 || n > q.options.length) return false;
      if (chosen?.qid === q.qid && chosen.n === n) {
        setChosen(null);
        void app.answer(q.qid, q.options[n - 1]);
      } else setChosen({ qid: q.qid, n });
      return true;
    },
    confirmPick: () => {
      const q = newestOpen;
      if (!q || !chosen || chosen.qid !== q.qid) return false;
      setChosen(null);
      void app.answer(q.qid, q.options[chosen.n - 1]);
      return true;
    },
    cancelPick: () => {
      if (!chosen) return false;
      setChosen(null);
      return true;
    },
    canInterrupt: () => canInt,
  }));

  return (
    <section className="dk-pane" data-active={active || undefined} onMouseDown={onFocus} onFocusCapture={onFocus} aria-label={titleOf(info)}>
      <header className="dk-pane__bar">
        <span className="dk-pane__title">{titleOf(info)}</span>
        {(project || agentChat) && badge && badge !== "none" ? <span className="state" data-state={badge}>{stateWord(badge)}</span> : null}
        <span className="dk-pane__sub">
          {agentChat ? `${info.group?.path ?? ""} · agent` : info?.kind === "group" ? `agents: ${info.group?.agents.join(", ") || "none"} · members: ${info.group?.members.join(", ") || "none"}` : info?.kind === "main" ? "main conversation" : [info?.worker ? `${info.worker.kind} ${info.worker.id}` : null, info?.cwd].filter(Boolean).join(" · ")}
        </span>
        {project && !info?.archived && canInt ? (
          <button type="button" className="dk-btn" onClick={() => void ws.control(id, "interrupt")} title="End the current turn; the session stays (Esc)"><InterruptIcon /> Interrupt</button>
        ) : null}
        {project && !info?.archived && info?.worker && !["stopped", "exited"].includes(info.worker.state) ? (
          <button type="button" className="dk-btn ctl-danger" data-tone="danger" onClick={() => void ws.control(id, "stop")} title={`Stop ${titleOf(info)}: ends the agent now`} aria-label={`Stop ${titleOf(info)}`}><StopIcon /> Stop</button>
        ) : null}
        {onClose ? (
          <button type="button" className="dk-iconbtn" onClick={onClose} aria-label="Close this pane" title="Close split"><XIcon /></button>
        ) : null}
        {corner}
      </header>
      {info?.kind === "main" ? <HoldBanner c={controls} variant="desk" /> : null}
      <div className="dk-scroll" ref={scroller} onScroll={onScroll}>
        <div className="dt">
          {state?.loadingOlder ? <p className="dt-notice" role="status">Loading older messages…</p> : state?.more && items.length ? <p className="dt-notice">↑ scroll up for older messages</p> : null}
          {!state ? <p className="dt-notice">Loading…</p> : null}
          {state && !items.length && !liveRow ? (
            <div className="dt-empty">
              <p className="dt-empty__title">✻ {agentChat ? `${info.title} · agent` : project ? `${info?.title ?? "Project"} · project thread` : info?.kind === "group" ? `${info.title} · shared room` : "Aetheris · main conversation"}</p>
              <p>{info?.kind === "group" ? "The group's shared room: everyone in the group sees it. Start with an agent's name to address it; otherwise it goes to the group's default agent." : agentChat ? "Messages here go straight to this agent. Ari sees this conversation too; anything that changes code, deploys or costs money waits for his approval." : project ? "Messages here go straight to this project's worker. Shift+Tab in the prompt to ask Aetheris about it instead." : "Ask Aetheris anything: what's running, start a project, plan something, or hand work to a builder."}</p>
            </div>
          ) : null}
          {groupRepeats(items, sysText, itemTs).map(({ item: it, repeat }) => (
            <div key={it.key} id={`it-${id}-${it.key}`} className="dt-it">
            <TranscriptItem item={it} repeat={repeat} thread={id} who={who} receipt={byKey.get(it.key)} act={act} onAnswer={app.answer} canInterrupt={canInt} keysFor={active ? newestOpen?.qid ?? null : null} chosen={chosen && chosen.qid === newestOpen?.qid ? chosen.n : null} />
            </div>
          ))}
          {liveRow ? <SpinnerLine since={since} esc={canInt} label={who} activity={plainActivity(info?.worker?.activity)} /> : null}
          {footer ? <p className="dt-bg" role="status"><span className="bg-footer__dot" aria-hidden />{footer}</p> : null}
        </div>
      </div>
      {info?.kind === "main" ? <InboxBar c={controls} variant="desk" /> : null}
      {agentChat && info.archived ? (
        <p className="g-readonly" role="note">{info.title} has left {info.group?.path || "this group"}: this past conversation is read-only.</p>
      ) : <Prompt
        ref={prompt}
        thread={id}
        project={project ? info?.title ?? "project" : null}
        agent={agentChat ? info.title : null}
        room={info?.kind === "group" ? { name: info.title, agent: info.group?.default_agent ?? (info.group?.agents.length === 1 ? info.group.agents[0] : null) } : null}
        workerLabel={project && info?.worker ? `(${info.worker.kind} ${info.worker.id})` : null}
        onSend={(text, to, attachments) => {
          atBottom.current = true;
          void app.send(id, text, to, attachments);
        }}
        onCommand={(name, arg) => {
          if (name === "ask") atBottom.current = true;
          onCommand(id, name, arg);
        }}
      />}
    </section>
  );
});
