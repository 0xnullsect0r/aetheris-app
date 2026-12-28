// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Composer } from "@/components/chat/Composer";
import { ImageStrip } from "@/components/chat/Images";
import { Markdown } from "@/components/chat/Markdown";
import { QuestionCard } from "@/components/chat/QuestionCard";
import { StatusTag } from "@/components/chat/StatusTag";
import { stableOrder } from "@/lib/stable-order";
import { clock, LiveWorkingRow, TurnBlock } from "@/components/chat/TurnBlock";
import { useAetheris, type ThreadInfo } from "@/components/chat/useAetheris";
import { usePresence } from "@/components/chat/usePresence";
import { DesktopApp } from "@/components/desktop/DesktopApp";
import { ArchiveIcon, BackIcon, GearIcon, InterruptIcon, PauseIcon, PlayIcon, SpeakerIcon, StopIcon } from "@/components/icons";
import { Mark } from "@/components/Mark";
import { computeReceipts, entriesOf, type Receipt } from "@/lib/receipts";
import { ActivityButton, ActivitySheet } from "@/components/chat/ActivityFeed";
import type { AeEvent, GuestViewer, Item, ThreadState } from "@/lib/timeline";
import { fromOthersFor, ownLabel, senderLabel, withoutAddressLine } from "@/lib/timeline";
import { postJson } from "@/components/api";
import { FolderTree } from "@/components/chat/FolderTree";
import { groupByFolder, refChain } from "@/lib/folder-tree";
import { HoldBanner, InboxBar, OwnerControls } from "@/components/chat/Controls";
import { ControlContext, useControl, useControls } from "@/components/chat/useControl";
import { stoppable } from "@/lib/control";
import { toTag } from "@/lib/timeline";
import { PriorityPicker, PriorityPrompt, UsagePanel, UsageWidget } from "@/components/usage/Usage";
import { useQuiet } from "@/lib/quiet";
import { shownUsage, type UsageAction } from "@/lib/usage";
import { groupRepeats, itemTs, repeatStamp, sysText, systemPreview, type Repeated } from "@/lib/workspace";
import { useSettledState } from "@/components/chat/useSettled";
import { backgroundFooter, badgeState, isWorking, needsLiveRow, plainActivity, rowLine } from "@/lib/worker-status";

export const ago = (ts: number) => {
  const s = Math.max(0, Date.now() / 1000 - ts);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
};

/** A one-line preview of markdown: no markers, one space between words. */
export const plain = (md: string) => /^\s*\(system:/i.test(md) ? `Worker events · ${systemPreview(md)}` : withoutAddressLine(md).replace(/```[\s\S]*?```/g, " ").replace(/[*_`#>|]+/g, "").replace(/^\s*[-+]\s+/gm, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ").trim();

export function threadState(t: ThreadInfo): string {
  if (t.kind === "main") return "";
  return badgeState(t) ?? "none";
}

/** The state word on a badge: "background" reads "waiting" (it waits on background work). */
export const stateWord = (st: string) => (st === "background" ? "waiting" : st);

function Rail({ threads, current, connected, usageAction, onStop }: { threads: ThreadInfo[] | null; current: string | null; connected: boolean; usageAction: (a: UsageAction) => ReturnType<typeof postJson>; onStop: (t: ThreadInfo) => void }) {
  const controls = useControls();
  const usage = shownUsage(threads?.find((t) => t.kind === "main")?.usage);
  const [open, setOpen] = useState(false);
  const [picker, setPicker] = useState<"first" | "edit" | null>(null);
  return (
    <nav className="rail" aria-label="Threads">
      <div className="rail__head">
        <Mark size={22} />
        <span>Aetheris</span>
        {usage ? <span className="ml-auto"><UsageWidget u={usage} variant="chip" open={open} onToggle={() => setOpen((o) => !o)} /></span> : null}
        <span className={`conn${usage ? "" : " ml-auto"}`} data-ok={connected} title={connected ? "Live" : "Reconnecting"}>{connected ? "live" : "offline"}</span>
      </div>
      {usage && open ? <UsagePanel u={usage} threads={threads} act={usageAction} placement="sheet" onClose={() => setOpen(false)} onPriorities={() => (setOpen(false), setPicker("edit"))} /> : null}
      {usage && picker ? <PriorityPicker u={usage} threads={threads} act={usageAction} first={picker === "first"} onClose={() => setPicker(null)} /> : null}
      <HoldBanner c={controls} variant="phone" />
      <OwnerControls c={controls} threads={threads} variant="phone" />
      <div className="rail__list">
        <PriorityPrompt u={usage} onChoose={() => setPicker("first")} />
        {threads == null ? <p className="eyebrow px-4 py-3">Loading…</p> : null}
        {(() => {
          const flat = (threads ?? []).filter((t) => !t.archived);
          const archived = (threads ?? []).filter((t) => t.archived);
          const main = flat.filter((t) => t.kind === "main");
          const tree = groupByFolder(flat.filter((t) => t.kind !== "main"), (t) => t.folder);
          const row = (t: ThreadInfo, archivedRow = false) => {
            const st = threadState(t);
            // a project's waiting state lives in its status tag; the line shows what a turn in flight is doing, else the preview
            const line = st === "running" || (st === "background" && t.kind !== "project") ? rowLine(t.worker, Date.now() / 1000) : null;
            const link = (
              <Link className={archivedRow ? "tlink tlink--archived" : "tlink"} href={`/chat/${encodeURIComponent(t.id)}`} aria-current={current === t.id ? "page" : undefined}>
                <span className="tlink__name">{t.kind === "main" ? "Aetheris" : t.title}</span>
                <span className="tlink__time">{t.last ? ago(t.last.ts) : ""}</span>
                {t.shared_with?.length ? <span className="tlink__shared" title={`Shared with ${t.shared_with.join(", ")}: they talk to this agent here`}>shared with {t.shared_with.join(", ")}</span> : null}
                {line ? (
                  <span className="tlink__status" data-state={st}>{line}</span>
                ) : t.last?.preview ? (
                  <span className="tlink__preview">{plain(t.last.preview)}</span>
                ) : archivedRow ? <span className="tlink__preview">archived</span> : null}
                {t.kind === "project" ? (
                  // the project's one status tag: worker state, run state and open questions in one (lib/project-status.ts)
                  <span className="tlink__meta"><StatusTag t={t} /></span>
                ) : (st && st !== "none") || t.pending_questions ? (
                  <span className="tlink__meta">
                    {st && st !== "none" ? <span className="state" data-state={st}>{stateWord(st)}</span> : null}
                    {t.pending_questions ? <span className="badge" aria-label={`${t.pending_questions} open questions`}>{t.pending_questions}?</span> : null}
                  </span>
                ) : null}
              </Link>
            );
            // a running agent gets its own Stop beside the row (a button can't sit inside the link)
            return t.kind === "project" && !t.archived && stoppable(t.worker) ? (
              <div className="row-ctl">
                {link}
                <button type="button" className="row-stop" onClick={() => onStop(t)} aria-label={`Stop ${t.title}`} title={`Stop ${t.title}`}><StopIcon /></button>
              </div>
            ) : link;
          };
          return (
            <>
              {main.map((t) => <div key={t.id}>{row(t)}</div>)}
              {flat.length > main.length ? <p className="eyebrow px-4 pt-4 pb-1">Projects</p> : null}
              {/* the owner's sidebar folders (docs/guests.md, "Sidebar folders"), then the agents in none */}
              <FolderTree roots={tree.roots} row={(t) => row(t)} itemKey={(t) => t.id} storageKey="aetheris.folders.owner" open={refChain(flat.find((t) => t.id === current)?.folder)} />
              <div className="rail__group">{stableOrder(tree.loose, (t) => t.id).map(({ item: t, key, order }) => <div key={key} style={{ order }}>{row(t)}</div>)}</div>
              {archived.length ? (
                <details className="rail__archived" open={!!archived.find((t) => t.id === current)}>
                  <summary className="eyebrow">
                    <span>Archived ({archived.length})</span>
                    <span className="activity__chev" aria-hidden>›</span>
                  </summary>
                  {archived.map((t) => (
                    <Link key={t.id} className="tlink tlink--archived" href={`/chat/${encodeURIComponent(t.id)}`} aria-current={current === t.id ? "page" : undefined}>
                      <span className="tlink__name">{t.title}</span>
                      <span className="tlink__time">{t.last ? ago(t.last.ts) : ""}</span>
                    </Link>
                  ))}
                </details>
              ) : null}
            </>
          );
        })()}
      </div>
      <div className="rail__foot">
        <Link className="icon-btn" href="/settings" data-variant="ghost">
          <GearIcon /> Settings
        </Link>
      </div>
    </nav>
  );
}

export interface ReceiptActions {
  retry: (clientId: string) => void;
  resend: (key: string) => void;
  /** Project threads only. */
  ask?: (text: string) => void;
}

/** The small line under the owner's message: "Sent", "No reply yet · Resend · Ask Aetheris", … */
export function ReceiptLine({ r, clientId, text, act }: { r: Receipt; clientId?: string; text: string; act: ReceiptActions }) {
  return (
    <p className="receipt" data-state={r.state} role="status">
      <span>{r.text}</span>
      {r.retry && clientId ? <><span aria-hidden>·</span><button type="button" className="receipt__act" onClick={() => act.retry(clientId)}>Retry</button></> : null}
      {r.resend ? <><span aria-hidden>·</span><button type="button" className="receipt__act" onClick={() => act.resend(r.key)}>Resend</button></> : null}
      {r.ask && act.ask ? <><span aria-hidden>·</span><button type="button" className="receipt__act" onClick={() => act.ask?.(text)}>Ask Aetheris</button></> : null}
    </p>
  );
}

/**
 * One item of a thread. `viewer`: a guest reading their agent chat (docs/guests.md): their own messages are "You",
 * the owner's are the owner's name, nothing else changes.
 */
export function ItemView({ item, showThinking, who, onAnswer, receipt, act, repeat, viewer }: { item: Item; repeat?: Repeated; showThinking: boolean; who: string; onAnswer: (q: string, a: string) => Promise<{ ok: boolean; data: Record<string, unknown> }>; receipt?: Receipt; act: ReceiptActions; viewer?: GuestViewer }) {
  switch (item.type) {
    case "turn":
      return <TurnBlock turn={item.turn} messages={item.messages} showThinking={showThinking} who={item.turn.actor && item.turn.actor !== "aetheris" ? who : "Aetheris"} />;
    case "question":
      return <QuestionCard q={item.question} onAnswer={onAnswer} />;
    case "notice":
      return <p className="notice" data-level={item.notice.level}>{item.notice.text}</p>;
    case "message": {
      const m = item.message;
      const others = fromOthersFor(m, viewer);
      const tag = toTag(m, viewer);
      const toEl = tag ? <span className="msg__to" data-you={tag === "to you" || undefined}>{tag}</span> : null;
      if (m.role === "user" && others) {
        return (
          <div className="msg" data-actor={m.actorType}>
            <div className="msg__label">
              <span className="msg__who sender-tag" data-actor={m.actorType}>{senderLabel(m)}</span>
              {toEl}
              <span className="msg__time">{clock(m.ts)}</span>
            </div>
            {m.text ? <div className="msg__body">{m.text}</div> : null}
            <ImageStrip images={m.attachments ?? []} />
          </div>
        );
      }
      if (m.role === "user") {
        return (
          <div className={`msg msg--user${m.pending ? " msg--pending" : ""}${m.failed ? " msg--failed" : ""}`}>
            <div className="msg__label">
              {m.source && m.source !== "app" && m.source !== "aetheris" ? <span className="msg__src">via {m.source}</span> : null}
              <span className="msg__who" data-actor={m.actorType === "guest_agent" ? m.actorType : undefined}>{m.source === "aetheris" ? "Aetheris → worker" : ownLabel(m)}</span>
              {toEl}
              <span className="msg__time">{clock(m.ts)}</span>
            </div>
            {m.text ? <div className="msg__body">{m.text}</div> : null}
            <ImageStrip images={m.attachments ?? []} />
            {receipt ? <ReceiptLine r={receipt} clientId={m.clientId} text={m.text} act={act} /> : null}
          </div>
        );
      }
      if (m.role === "system") {
        return (
          <details className="msg msg--system">
            <summary className="msg__label"><span className="msg__src">{m.source === "events" ? "Worker events" : "System"} · {repeatStamp(m.ts, repeat, clock)}</span> <span className="msg__preview">{systemPreview(m.text)}</span></summary>
            <div className="msg__body"><Markdown text={m.text} /></div>
            <ImageStrip images={m.attachments ?? []} />
          </details>
        );
      }
      return (
        <div className="msg">
          <div className="msg__label">
            <span className="msg__who">{m.senderTag ? (viewer ? m.senderTag.replace(/ \(agent\)$/, "") : m.senderTag) : m.source === "worker" ? who : "Aetheris"}</span>
            {m.actorType === "agent" ? <span className="state">agent</span> : null}
            {toEl}
            <span className="msg__time">{clock(m.ts)}</span>
            {m.urgency && m.urgency !== "normal" && m.urgency !== "low" ? <span className="state" data-state="error">{m.urgency}</span> : null}
          </div>
          {m.text ? <Markdown text={m.text} /> : null}
          <ImageStrip images={m.attachments ?? []} />
        </div>
      );
    }
  }
}

function ThreadView({ info, state: rawState, app }: { info: ThreadInfo | null; id: string; state: ThreadState | undefined; app: ReturnType<typeof useAetheris> }) {
  // An agent's turn the backend left open reads as ended once the agent isn't working (lib/stale-turns.ts).
  const state = useSettledState(rawState, info);
  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const prevHeight = useRef(0);
  const [busy, setBusy] = useState<string | null>(null);
  // the header Stop's result goes below the header, in the flow (an overlay would cover the hold banner's Resume)
  const [barNote, setBarNote] = useState<HTMLDivElement | null>(null);
  const [speaking, setSpeaking] = useState<HTMLAudioElement | null>(null);
  const id = info?.id ?? "";
  const project = info?.kind === "project";
  const who = project ? (info?.worker ? `${info.worker.kind} ${info.worker.id}` : "Worker") : "Aetheris";
  const settings = app.settings;
  const controls = useControls();
  const isMain = info?.kind === "main";
  const [feedOpen, setFeedOpen] = useState(false);

  // Stay pinned to the bottom while new content arrives, unless the owner scrolled up.
  // Only new content scrolls (not opening a turn's timeline).
  const last = state?.items.at(-1);
  const signature = `${state?.items.length ?? 0}:${last?.key ?? ""}:${last?.type === "turn" ? `${last.turn.steps.length}:${last.turn.liveText.length}:${last.turn.liveThinking.length}:${last.messages.length}:${!!last.turn.end}` : ""}:${info?.worker?.state ?? ""}`;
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

  // Voice replies (off by default): new assistant messages in this thread are read out.
  useEffect(() => {
    if (!settings?.voiceReplies) return;
    return app.subscribe((e: AeEvent) => {
      if (e.thread !== id || e.kind !== "message" || e.data.role !== "assistant") return;
      void fetch("/api/a/tts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: String(e.data.text ?? "").slice(0, 4000) }) })
        .then((r) => (r.ok ? r.blob() : null))
        .then((b) => {
          if (!b) return;
          const a = new Audio(URL.createObjectURL(b));
          setSpeaking(a);
          a.onended = () => setSpeaking(null);
          void a.play().catch(() => setSpeaking(null));
        });
    });
  }, [settings?.voiceReplies, app, id]);

  const running = !!state && Object.values(state.turns).some((t) => !t.end);
  const badge = info ? threadState(info) : "";
  // The header says running but no turn is open here (it began before this page loaded, or its
  // turn_start was missed): show the working row anyway, until real turn events replace it.
  const liveRow = project && !!state && needsLiveRow(info?.worker, running);
  const footer = project && !!state && badge === "background" ? backgroundFooter(info?.worker, Date.now() / 1000) : null;
  const ctl = async (action: "interrupt" | "stop" | "pause" | "resume" | "archive" | "unarchive") => {
    if (action === "stop" && !confirm(stopConfirm(info?.title ?? "this agent"))) return;
    if (action === "archive" && !confirm("Archive this project? It leaves the list (find it under Archived) and Aetheris treats it as done. You can restore it.")) return;
    setBusy(action);
    const r = await app.control(id, action);
    setBusy(null);
    if (!r.ok) alert(String(r.data.error ?? "That didn't work."));
  };

  const items = state?.items ?? [];
  // Receipts come from timestamps on every render; the timer only wakes the page when a state is
  // due to change, and coming back to the tab recomputes at once.
  const [, setWake] = useState(0);
  const workerBusy = isWorking(info?.worker?.state);
  const rc = computeReceipts(entriesOf(items), { project, workerBusy, now: Date.now() / 1000 });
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
  return (
    <section className="main" aria-label={info ? (info.kind === "main" ? "Aetheris" : info.title) : "Thread"}>
      <header className="bar">
        <Link className="icon-btn back" href="/chat" data-variant="ghost" aria-label="All threads"><BackIcon /></Link>
        <div className="min-w-0">
          <p className="bar__title">{info ? (info.kind === "main" ? "Aetheris" : info.title) : "…"}</p>
          <p className="bar__sub">
            {project && info ? <StatusTag t={info} withDetail /> : null}
            <span>
              {info?.kind === "main" ? "Your main conversation" : info?.worker ? `${info.worker.kind} ${info.worker.id}${info.cwd ? ` · ${info.cwd}` : ""}` : info?.cwd ?? ""}
            </span>
          </p>
        </div>
        <div className="bar__actions">
          {isMain ? <ActivityButton state={state} open={feedOpen} onToggle={() => setFeedOpen((o) => !o)} /> : null}
          {isMain ? <OwnerControls c={controls} threads={app.threads} variant="phone" only="hold" noteTarget={barNote} /> : null}
          {speaking ? (
            <button type="button" className="icon-btn" onClick={() => { speaking.pause(); setSpeaking(null); }} aria-label="Stop reading aloud"><SpeakerIcon /> Stop</button>
          ) : null}
          {project && info?.archived ? (
            <button type="button" className="icon-btn" disabled={busy != null} onClick={() => ctl("unarchive")}><ArchiveIcon /> <span className="hidden sm:inline">Restore</span></button>
          ) : null}
          {project && !info?.archived ? (
            <>
              {info?.worker?.state === "running" || running ? (
                <button type="button" className="icon-btn" disabled={busy != null} onClick={() => ctl("interrupt")} title="End the current turn; the session stays"><InterruptIcon /> <span className="hidden sm:inline">Interrupt</span></button>
              ) : null}
              {info?.paused ? (
                <button type="button" className="icon-btn" disabled={busy != null} onClick={() => ctl("resume")}><PlayIcon /> <span className="hidden sm:inline">Resume</span></button>
              ) : (
                <button type="button" className="icon-btn" disabled={busy != null} onClick={() => ctl("pause")}><PauseIcon /> <span className="hidden sm:inline">Pause</span></button>
              )}
              <button type="button" className="icon-btn" data-tone="danger" disabled={busy != null || !info?.worker} onClick={() => ctl("stop")}><StopIcon /> <span className="hidden sm:inline">Stop</span></button>
              <button type="button" className="icon-btn" disabled={busy != null} onClick={() => ctl("archive")} title="Archive this project"><ArchiveIcon /> <span className="hidden lg:inline">Archive</span></button>
            </>
          ) : null}
        </div>
      </header>
      {isMain ? <div className="bar-note" ref={setBarNote} /> : null}
      {isMain && feedOpen ? <ActivitySheet state={state} onClose={() => setFeedOpen(false)} /> : null}
      <HoldBanner c={controls} variant="phone" />
      <div className="scroll" ref={scroller} onScroll={onScroll}>
        <div className="convo">
          {state?.more && items.length ? <p className="notice">Scroll up for older messages</p> : null}
          {!state ? <p className="notice">Loading…</p> : null}
          {state && !items.length && !liveRow ? (
            <div className="empty">
              <p className="eyebrow">{project ? "Project thread" : "Main conversation"}</p>
              <p className="text-paper">
                {project
                  ? "Messages here go straight to this project's worker. Switch to Aetheris below to ask the orchestrator about it instead."
                  : "Ask Aetheris anything: what's running, start a project, plan something, or hand work to a builder. Every thought and tool call shows up here as it happens."}
              </p>
            </div>
          ) : null}
          {groupRepeats(items, sysText, itemTs).map(({ item: it, repeat }) => (
            <ItemView key={it.key} item={it} repeat={repeat} showThinking={!!settings?.showThinking} who={who} onAnswer={app.answer} receipt={byKey.get(it.key)} act={act} />
          ))}
          {liveRow ? <LiveWorkingRow activity={plainActivity(info?.worker?.activity)} label={who} /> : null}
          {footer ? <p className="bg-footer" role="status"><span className="bg-footer__dot" aria-hidden />{footer}</p> : null}
        </div>
      </div>
      {isMain ? <InboxBar c={controls} variant="phone" /> : null}
      <Composer
        project={project}
        draftKey={id}
        dictation={!!settings?.dictation}
        onSend={(text, to, attachments) => {
          atBottom.current = true;
          void app.send(id, text, to, attachments);
        }}
      />
    </section>
  );
}

/** The desktop workspace from this width up; below it, the phone/tablet layout. */
const DESKTOP = "(min-width: 1100px)";
const subscribeDesk = (f: () => void) => {
  const m = matchMedia(DESKTOP);
  m.addEventListener("change", f);
  return () => m.removeEventListener("change", f);
};

/** The confirmation before a per-agent Stop (the backend now really ends the agent). */
export const stopConfirm = (name: string) => `Stop ${name}? This ends the agent now; whatever it was doing stops.`;

export function ChatApp() {
  const app = useAetheris();
  const controls = useControl(app.subscribe);
  useQuiet();   // starts the idle/hidden watch that pauses animations (lib/quiet.ts)
  usePresence();   // while the owner uses this tab, the other clients hold their notifications
  const pathname = usePathname();
  const router = useRouter();
  const raw = pathname.startsWith("/chat/") ? pathname.slice(6) : null;
  const current = useMemo(() => {
    if (!raw) return null;
    try {
      return decodeURIComponent(raw);
    } catch {
      return null;
    }
  }, [raw]);
  const [wide, setWide] = useState(true);
  useEffect(() => {
    const m = matchMedia("(min-width: 861px)");
    const f = () => setWide(m.matches);
    f();
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, []);

  // On a wide screen /chat opens the main conversation.
  const shown = current ?? (wide ? "main" : null);
  useEffect(() => {
    if (shown) void app.ensureLoaded(shown);
  }, [shown, app.ensureLoaded]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (current && app.threads && !app.threads.some((t) => t.id === current)) {
      // A project thread can disappear (archived); fall back to the list.
      router.replace("/chat");
    }
  }, [current, app.threads, router]);

  const desk = useSyncExternalStore(subscribeDesk, () => matchMedia(DESKTOP).matches, () => false);
  if (desk) return <ControlContext.Provider value={controls}><DesktopApp app={app} current={current ?? "main"} /></ControlContext.Provider>;

  const info = app.threads?.find((t) => t.id === shown) ?? (shown === "main" ? ({ id: "main", kind: "main", title: "Aetheris", worker: null, paused: false, pending_questions: 0, last: null } as ThreadInfo) : null);

  return (
    <ControlContext.Provider value={controls}>
    <div className="app" data-view={current ? "thread" : "list"}>
      <Rail threads={app.threads} current={shown} connected={app.connected} usageAction={app.usageAction} onStop={async (t) => {
        if (!confirm(stopConfirm(t.title))) return;
        const r = await app.control(t.id, "stop");
        if (!r.ok) alert(String(r.data.error ?? "That didn't work."));
      }} />
      {app.backendDown && !app.threads ? (
        <section className="main">
          <div className="empty">
            <p className="eyebrow">Can&apos;t reach Aetheris</p>
            <p className="text-paper">The website is up, but the Aetheris backend isn&apos;t answering. Check that the aetheris service runs and that AETHERIS_API_URL and AETHERIS_APP_TOKEN match.</p>
            <button type="button" className="btn btn-secondary" onClick={() => void app.reloadThreads()}>Try again</button>
          </div>
        </section>
      ) : shown ? (
        <ThreadView key={shown} id={shown} info={info} state={app.states[shown]} app={app} />
      ) : (
        <section className="main" />
      )}
    </div>
    </ControlContext.Provider>
  );
}
