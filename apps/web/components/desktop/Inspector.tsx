// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import Link from "next/link";
import { useMode } from "@/components/desktop/mode";
import { useState, type ReactNode } from "react";
import { ago, stateWord, threadState } from "@/components/chat/ChatApp";
import { attachmentUrl, ImageStrip, Lightbox } from "@/components/chat/Images";
import { clock } from "@/components/chat/TurnBlock";
import type { ThreadInfo } from "@/components/chat/useAetheris";
import { useWorkspace, type App } from "@/components/desktop/context";
import { interruptible, titleOf } from "@/components/desktop/Pane";
import { OutputLines } from "@/components/desktop/Transcript";
import { AgentStop, OwnerPanel } from "@/components/chat/Controls";
import { StatusTag } from "@/components/chat/StatusTag";
import { stableOrder } from "@/lib/stable-order";
import { ActivityList } from "@/components/chat/ActivityFeed";
import { ArchiveIcon, CopyIcon, InterruptIcon, PauseIcon, PlayIcon, XIcon } from "@/components/icons";
import { bashCommand } from "@/lib/timeline";
import { backgroundLine, plainActivity, waitingOn } from "@/lib/worker-status";
import { findStep, openQuestions, threadImages, toolTitle } from "@/lib/workspace";
import { optionAnswer } from "@/lib/answers";

function Copy({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="dk-mini"
      onClick={() => void navigator.clipboard?.writeText(text).then(() => {
        setDone(true);
        setTimeout(() => setDone(false), 1400);
      })}
    >
      <CopyIcon /> {done ? "Copied" : label}
    </button>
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

function ToolDetail({ app, thread, callId, onClose }: { app: App; thread: string; callId: string; onClose: () => void }) {
  const found = findStep(app.states[thread]?.items ?? [], callId);
  if (!found) return <p className="dk-insp__empty">That tool call is no longer loaded.</p>;
  const { step, turn } = found;
  const t = toolTitle(step);
  const cmd = bashCommand(step);
  const input = cmd ?? JSON.stringify(step.input, null, 2);
  const r = step.result;
  const parent = step.parent ? findStep(app.states[thread]?.items ?? [], step.parent) : null;
  return (
    <div className="dk-detail">
      <div className="dk-detail__head">
        <span className="dt-dot" data-state={!r ? "running" : r.isError ? "error" : "ok"} aria-hidden>●</span>
        <span className="dk-detail__title"><b>{t.name}</b>{t.arg ? `(${t.arg})` : ""}</span>
        <button type="button" className="dk-iconbtn" onClick={onClose} aria-label="Close the tool detail"><XIcon /></button>
      </div>
      <dl className="dk-kv">
        <KV k="Status">{!r ? (turn.end ? "no result (the turn ended without it)" : "running…") : r.isError ? "error" : "done"}{r?.truncated ? " · output cut by the backend" : ""}</KV>
        <KV k="Tool">{step.name} <span className="dk-dim">({step.kind})</span></KV>
        <KV k="Started">{clock(step.ts)} <span className="dk-dim">· turn {clock(turn.started)}</span></KV>
        {parent ? <KV k="Inside">{toolTitle(parent.step).name}({toolTitle(parent.step).arg})</KV> : null}
        <KV k="Call">{step.callId}</KV>
      </dl>
      <div className="dk-sec">
        <div className="dk-sec__head"><span>{cmd != null ? "Command" : "Input"}</span><Copy text={input} /></div>
        <pre className="dk-pre">{cmd != null ? <><span className="term__prompt">$ </span>{cmd}</> : input}</pre>
      </div>
      <div className="dk-sec">
        <div className="dk-sec__head">
          <span>{r?.isError ? "Error" : "Output"}{r ? ` · ${r.output ? r.output.split("\n").length : 0} lines` : ""}</span>
          {r?.output ? <Copy text={r.output} /> : null}
        </div>
        {r ? (
          <div className="dk-pre dk-pre--out" data-err={r.isError || undefined}>
            {r.output || step.name === "Edit" || step.name === "MultiEdit" ? <OutputLines step={step} full /> : "(no output)"}
          </div>
        ) : (
          <p className="dk-dim">{turn.end ? "No result came back before the turn ended." : "Still running…"}</p>
        )}
        {r?.attachments.length ? <ImageStrip images={r.attachments} compact /> : null}
      </div>
      <button type="button" className="dk-mini" onClick={() => document.getElementById(`tool-${callId}`)?.scrollIntoView({ block: "center", behavior: "smooth" })}>Show in transcript</button>
    </div>
  );
}

function Gallery({ items }: { items: ReturnType<typeof threadImages> }) {
  const [open, setOpen] = useState<number | null>(null);
  if (!items.length) return <p className="dk-dim">No images in this thread yet.</p>;
  const list = items.map((x) => x.attachment);
  return (
    <>
      <div className="dk-gallery">
        {items.map((x, i) => (
          <button key={x.attachment.id} type="button" onClick={() => setOpen(i)} title={`${x.attachment.name} · ${x.from} · ${clock(x.ts)}`} aria-label={`Open image ${x.attachment.name}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={attachmentUrl(x.attachment)} alt={x.attachment.name} loading="lazy" />
          </button>
        ))}
      </div>
      {open != null ? <Lightbox images={list} start={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function Controls({ info, app }: { info: ThreadInfo; app: App }) {
  const ws = useWorkspace();
  if (info.kind !== "project") return null;
  const id = info.id;
  if (info.archived) {
    return (
      <div className="dk-ctl">
        <button type="button" className="dk-btn" onClick={() => void ws.control(id, "unarchive")}><ArchiveIcon /> Restore</button>
      </div>
    );
  }
  return (
    <div className="dk-ctl">
      <button type="button" className="dk-btn" disabled={!interruptible(info, app)} onClick={() => void ws.control(id, "interrupt")} title="End the current turn; the session stays (Esc)"><InterruptIcon /> Interrupt <span className="dk-key">Esc</span></button>
      {info.paused ? (
        <button type="button" className="dk-btn" onClick={() => void ws.control(id, "resume")}><PlayIcon /> Resume</button>
      ) : (
        <button type="button" className="dk-btn" onClick={() => void ws.control(id, "pause")}><PauseIcon /> Pause</button>
      )}
      <button type="button" className="dk-btn" onClick={() => void ws.control(id, "archive")}><ArchiveIcon /> Archive</button>
    </div>
  );
}

function Questions({ app, items }: { app: App; items: ReturnType<typeof openQuestions> }) {
  if (!items.length) return <p className="dk-dim">None open.</p>;
  return (
    <ul className="dk-qs">
      {items.map((q) => (
        <li key={q.qid}>
          <button type="button" className="dk-qs__text" onClick={() => document.getElementById(`q-${q.qid}`)?.scrollIntoView({ block: "center", behavior: "smooth" })}>{q.question}</button>
          {q.options.length ? (
            <div className="dk-qs__opts">
              {q.options.map((o, i) => <button key={`${i}:${o}`} type="button" className="dk-mini" onClick={() => { const a = optionAnswer(q.options, i); if (a != null) void app.answer(q.qid, a); }}><span className="dt-q__key">{i + 1}</span>{o}</button>)}
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** The right panel: the selected thread's worker, controls, questions and images, or a tool call's full input and output. */
export function Inspector({ app, thread, info, tab, setTab, onClose, corner }: { app: App; thread: string; info: ThreadInfo | null; tab: "thread" | "tool"; setTab: (t: "thread" | "tool") => void; onClose: () => void; corner?: ReactNode }) {
  const mode = useMode();
  const href = mode.href;
  const ws = useWorkspace();
  const items = app.states[thread]?.items ?? [];
  const w = info?.worker ?? null;
  const st = info ? threadState(info) : "";
  const now = Date.now() / 1000;
  const waiting = waitingOn(w);
  const images = threadImages(items);
  const qs = openQuestions(items);
  const sel = ws.selected;
  return (
    <aside className="dk-insp" aria-label="Inspector">
      <div className="dk-insp__tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "thread"} onClick={() => setTab("thread")}>Thread</button>
        <button type="button" role="tab" aria-selected={tab === "tool"} onClick={() => setTab("tool")} disabled={!sel}>Tool call</button>
        <span className="ml-auto" />
        {corner}
        <button type="button" className="dk-iconbtn" onClick={onClose} aria-label="Hide the inspector" title="Hide the inspector (Ctrl+I)">»</button>
      </div>
      <div className="dk-insp__body">
        {tab === "tool" && sel ? (
          <ToolDetail app={app} thread={sel.thread} callId={sel.callId} onClose={() => setTab("thread")} />
        ) : (
          <>
            <div className="dk-insp__title">
              {info?.kind === "project" ? null : <span className="dk-dot" data-state={info?.kind === "main" ? "main" : st} aria-hidden />}
              <b>{titleOf(info)}</b>
              {info?.kind === "project" ? null : st && st !== "none" ? <span className="state" data-state={st}>{stateWord(st)}</span> : null}
            </div>
            {info?.kind === "project" ? (
              <>
                <dl className="dk-kv">
                  <KV k="Status"><StatusTag t={info} withDetail /></KV>
                  {w ? <KV k="Worker">{w.kind} {w.id}</KV> : <KV k="Worker"><span className="dk-dim">none (a message starts one)</span></KV>}
                  {w?.state === "running" ? <KV k="Doing">{plainActivity(w.activity) || "Working"}</KV> : null}
                  {w?.state === "background" ? <KV k="Doing">{backgroundLine(w, now)}</KV> : null}
                  {waiting.length ? <KV k="Waits on">{waiting.map((x) => <code key={x} className="dk-chip">{x}</code>)}</KV> : null}
                  {w?.background?.jobs ? <KV k="Jobs">{w.background.jobs} background</KV> : null}
                  {info.cwd ? <KV k="cwd"><span className="dk-path">{info.cwd}</span></KV> : null}
                  {w?.task ? <KV k="Task">{w.task}</KV> : null}
                  {w ? <KV k="Totals">{w.turns} turns · {w.steps} steps</KV> : null}
                  {w?.last_activity ? <KV k="Active">{ago(w.last_activity) === "now" ? "just now" : `${ago(w.last_activity)} ago`}</KV> : null}
                </dl>
                <Controls info={info} app={app} />
                {!info.archived && !mode.guest ? <AgentStop info={info} onStop={() => ws.control(info.id, "stop")} /> : null}
              </>
            ) : info?.kind === "main" ? (
              <>
              <OwnerPanel threads={app.threads} />
              <div className="dk-sec">
                <div className="dk-sec__head"><span>Activity · {app.states[thread]?.activity?.length ?? 0}</span></div>
                <div className="dk-feed"><ActivityList entries={app.states[thread]?.activity ?? []} /></div>
              </div>
              <div className="dk-sec">
                <div className="dk-sec__head"><span>Workers</span></div>
                <ul className="dk-workers">
                  {/* stable DOM order, live order by CSS (lib/stable-order.ts): a status tick never moves a node */}
                  {stableOrder((app.threads ?? []).filter((t) => t.kind === "project" && !t.archived), (t) => t.id).map(({ item: t, key, order }) => {
                    return (
                      <li key={key} style={{ order }}>
                        <Link href={href(t.id)}>
                          <span className="dk-workers__name">{t.title}</span>
                          <StatusTag t={t} />
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
              </>
            ) : null}
            <div className="dk-sec">
              <div className="dk-sec__head"><span>Open questions · {qs.length}</span></div>
              <Questions app={app} items={qs} />
            </div>
            <div className="dk-sec">
              <div className="dk-sec__head"><span>Images · {images.length}</span></div>
              <Gallery items={images} />
            </div>
            {sel && sel.thread === thread ? (
              <button type="button" className="dk-mini" onClick={() => setTab("tool")}>Last opened tool call →</button>
            ) : null}
            <p className="dk-dim dk-insp__foot">Click any ● tool line in the transcript to see its full input and output here.</p>
          </>
        )}
      </div>
    </aside>
  );
}
