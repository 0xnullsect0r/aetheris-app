// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useEffect, useState } from "react";
import { ReceiptLine, type ReceiptActions } from "@/components/chat/ChatApp";
import { ImageStrip } from "@/components/chat/Images";
import { Markdown } from "@/components/chat/Markdown";
import { clock, FRAMES, useTicker } from "@/components/chat/TurnBlock";
import { useWorkspace } from "@/components/desktop/context";
import { stallText, type Receipt } from "@/lib/receipts";
import { answerProblem, optionAnswer, RECOMMENDATION } from "@/lib/answers";
import { useMode } from "@/components/desktop/mode";
import { fmtSeconds, fromOthersFor, ownLabel, senderLabel, toTag, gerundAt, liveCounts, turnSummary, type Item, type Message, type Question, type Step, type ThinkingStep, type ToolStep, type Turn } from "@/lib/timeline";
import { editDiff, outputPreview, repeatStamp, resultSummary, systemPreview, toolTitle, turnFlow, type Repeated } from "@/lib/workspace";

/** Shared by the transcript and the inspector: an output, its first lines or all of it. */
export function OutputLines({ step, full }: { step: ToolStep; full: boolean }) {
  const r = step.result;
  if (!r) return null;
  const diff = editDiff(step);
  const summary = resultSummary(step);
  if (diff && !r.isError) {
    const shown = full ? diff : diff.slice(0, 6);
    return (
      <>
        {summary ? <div className="dt-out__line dt-out__sum">{summary}</div> : null}
        {shown.map((d, i) => (
          <div key={i} className="dt-diff" data-sign={d.sign}><span className="dt-diff__sign">{d.sign}</span>{d.text || " "}</div>
        ))}
        {!full && diff.length > shown.length ? <div className="dt-out__more">… +{diff.length - shown.length} lines</div> : null}
      </>
    );
  }
  if (summary && !full) return <div className="dt-out__line dt-out__sum">{summary}</div>;
  if (!r.output) return <div className="dt-out__line dt-out__sum">{r.isError ? "Error (no output)" : "(No output)"}</div>;
  if (full) return <div className="dt-out__full" data-err={r.isError || undefined}>{r.output}</div>;
  const p = outputPreview(r.output, 4);
  return (
    <>
      {p.lines.map((l, i) => <div key={i} className="dt-out__line" data-err={r.isError || undefined}>{l || " "}</div>)}
      {p.more ? <div className="dt-out__more">… +{p.more} {p.more === 1 ? "line" : "lines"} (click to expand)</div> : null}
    </>
  );
}

function ToolRow({ step, nested, thread, depth = 0, ended = false }: { step: ToolStep; nested: Step[]; thread: string; depth?: number; ended?: boolean }) {
  const ws = useWorkspace();
  const [full, setFull] = useState(false);
  const t = toolTitle(step);
  // A finished turn whose tool never reported back (a lost result): say so instead of "running…" forever.
  const state = !step.result ? (ended ? "lost" : "running") : step.result.isError ? "error" : "ok";
  const selected = ws.selected?.thread === thread && ws.selected.callId === step.callId;
  const hasOut = !!step.result && (!!step.result.output || !!editDiff(step) || !!resultSummary(step));
  return (
    <div className="dt-tool" id={`tool-${step.callId}`} data-state={state} data-selected={selected || undefined}>
      <button type="button" className="dt-tool__head" onClick={() => ws.selectTool(thread, step.callId)} title="Open in the inspector">
        <span className="dt-dot" aria-hidden>●</span>
        <span className="dt-tool__name">{t.name}</span>
        {t.arg ? <span className="dt-tool__arg">({t.arg})</span> : null}
        {state === "running" ? <span className="dt-tool__run">running…</span> : state === "lost" ? <span className="dt-tool__run" title="The turn ended without this call's result">no result</span> : null}
        {step.result?.truncated ? <span className="dt-tool__run">cut</span> : null}
      </button>
      {!ws.toolsCollapsed && hasOut ? (
        <button type="button" className="dt-out" data-full={full || undefined} onClick={() => setFull(!full)} aria-expanded={full} title={full ? "Show less" : "Show all"}>
          <span className="dt-out__elbow" aria-hidden>└</span>
          <span className="dt-out__body"><OutputLines step={step} full={full} /></span>
        </button>
      ) : null}
      {!ws.toolsCollapsed && step.result?.attachments.length ? <div className="dt-out__imgs"><ImageStrip images={step.result.attachments} compact /></div> : null}
      {nested.length ? (
        <div className="dt-nest" data-depth={depth + 1}>
          {nested.map((c, i) => (c.type === "tool" ? <ToolRow key={c.callId} step={c} nested={[]} thread={thread} depth={depth + 1} ended={ended} /> : <ThinkingRow key={`t${i}`} step={c} />))}
        </div>
      ) : null}
    </div>
  );
}

function ThinkingRow({ step }: { step: ThinkingStep }) {
  const ws = useWorkspace();
  const [open, setOpen] = useState(ws.showThinking);
  return (
    <div className="dt-think">
      <button type="button" className="dt-think__head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span aria-hidden>✻</span> {step.seconds ? `Thought for ${fmtSeconds(step.seconds)}` : "Thinking"}
        <span className="dt-think__chev" aria-hidden>{open ? "▾" : "▸"}</span>
      </button>
      {open ? <div className="dt-think__text">{step.text}</div> : null}
    </div>
  );
}

/** Assistant text: "●" and the markdown, prose capped at a reading width. */
function Said({ m, who, streaming, to }: { m: { text: string; ts?: number; attachments?: Message["attachments"] }; who?: string; streaming?: boolean; /** "to Sam", "to you" */ to?: string | null }) {
  return (
    <div className="dt-said">
      <span className="dt-dot dt-dot--said" aria-hidden>●</span>
      <div className="dt-said__body">
        {who ? <p className="dt-who">{who}{to ? <> <span className="dt-to" data-you={to === "to you" || undefined}>{to}</span></> : null}{m.ts ? ` · ${clock(m.ts)}` : ""}</p> : null}
        {m.text ? <Markdown text={m.text} streaming={streaming} /> : null}
        <ImageStrip images={m.attachments ?? []} />
      </div>
    </div>
  );
}

/** "✻ Combobulating… (12 s · 4 tool calls · esc to interrupt)". */
export function SpinnerLine({ since, lastTs, openTool, tools, label, esc, activity }: { since: number; lastTs?: number; openTool?: boolean; tools?: number; label?: string; esc: boolean; activity?: string }) {
  const stalled = lastTs != null ? stallText({ lastTs, openTool }, Date.now() / 1000) : null;
  const tick = useTicker(true, stalled ? 5000 : 120);
  const elapsed = Math.max(0, Date.now() / 1000 - since);
  const parts = [fmtSeconds(elapsed)];
  if (tools) parts.push(`${tools} ${tools === 1 ? "tool call" : "tool calls"}`);
  if (label) parts.push(label);
  if (esc) parts.push("esc to interrupt");
  return (
    <div className="dt-spin" role="status" data-stalled={stalled ? "" : undefined}>
      <span className="dt-spin__glyph" aria-hidden>{stalled ? "·" : FRAMES[tick % FRAMES.length]}</span>
      <span className="dt-spin__word">{stalled ?? `${gerundAt(elapsed)}…`}</span>
      <span className="dt-spin__meta">({parts.join(" · ")})</span>
      {activity ? <span className="dt-spin__act">{activity}</span> : null}
    </div>
  );
}

function LiveThinking({ text }: { text: string }) {
  const ws = useWorkspace();
  const [open, setOpen] = useState(ws.showThinking);
  return (
    <div className="dt-think dt-think--live">
      <button type="button" className="dt-think__head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span aria-hidden>✻</span> Thinking… <span className="dt-think__chev" aria-hidden>{open ? "▾" : "▸"}</span>
      </button>
      {open ? <div className="dt-think__text">{text}</div> : null}
    </div>
  );
}

function TurnView({ turn, messages, who, thread, canInterrupt }: { turn: Turn; messages: Message[]; who: string | undefined; thread: string; canInterrupt: boolean }) {
  const ws = useWorkspace();
  const running = !turn.end;
  const [local, setLocal] = useState<boolean | null>(null);
  // "Collapse all" / "Expand all" overrides every turn's own toggle.
  useEffect(() => setLocal(null), [ws.turns.epoch]);
  const collapsed = !running && (local ?? ws.turns.collapsed);
  const flow = turnFlow(turn, messages);
  const counts = liveCounts(turn);
  const hasSteps = turn.steps.length > 0;
  return (
    <div className="dt-turn" data-running={running || undefined} data-collapsed={collapsed || undefined}>
      {collapsed ? (
        <>
          <button type="button" className="dt-turnsum" onClick={() => setLocal(false)} aria-expanded={false}>
            <span aria-hidden>▸</span> {turnSummary(turn.end!)} <span className="dt-turnsum__time">{clock(turn.started)}</span>
          </button>
          {messages.map((m) => <Said key={m.key} m={m} who={who} />)}
        </>
      ) : (
        <>
          {flow.map((e) => {
            if (e.type === "message") return <Said key={e.message.key} m={e.message} who={who} />;
            if (e.step.type === "thinking") return <ThinkingRow key={`th${e.ts}`} step={e.step} />;
            return <ToolRow key={e.step.callId} step={e.step} nested={e.children} thread={thread} ended={!!turn.end} />;
          })}
          {running && turn.liveThinking ? <LiveThinking text={turn.liveThinking} /> : null}
          {running && turn.liveText ? <Said m={{ text: turn.liveText }} streaming /> : null}
          {running ? (
            <SpinnerLine since={turn.started} lastTs={turn.lastTs} openTool={turn.steps.some((s) => s.type === "tool" && !s.result)} tools={counts.toolCalls + counts.bashCalls} label={turn.label || undefined} esc={canInterrupt} />
          ) : (
            <button type="button" className="dt-turnfoot" onClick={() => setLocal(true)} title="Collapse this turn" data-status={turn.end!.status}>
              <span className="dt-turnfoot__mark" aria-hidden>{turn.end!.status === "done" ? "✓" : turn.end!.status === "interrupted" ? "■" : "✗"}</span>{" "}
              {turnSummary(turn.end!)} · {fmtSeconds(turn.end!.seconds)}{turn.end!.costUsd != null ? ` · $${turn.end!.costUsd.toFixed(2)}` : ""} · {clock(turn.started)}
              {hasSteps || messages.length ? <span className="dt-turnfoot__act">collapse</span> : null}
            </button>
          )}
        </>
      )}
    </div>
  );
}

function QuestionBlock({ q, onAnswer, keys, chosen }: { q: Question; onAnswer: (qid: string, text: string) => Promise<{ ok: boolean; data: Record<string, unknown> }>; keys: boolean; chosen: number | null }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const answered = q.answer != null;
  // `a` is sent exactly as given: an option's full text, the recommendation, or a checked typed answer (lib/answers.ts).
  async function send(a: string | null) {
    if (a == null || busy) return;
    setBusy(true);
    setError("");
    const r = await onAnswer(q.qid, a);
    setBusy(false);
    if (!r.ok) setError(String(r.data.error ?? "Couldn't send the answer."));
    else setText("");
  }
  function typed() {
    // a shortcut key typed into this input ("?", "/", "k") and then Enter is not an answer
    const problem = answerProblem(text, q.options);
    if (problem) return setError(problem);
    void send(text.trim());
  }
  return (
    <section className="dt-q" id={`q-${q.qid}`} data-answered={answered} aria-label="Question from a worker">
      <p className="dt-q__head">? Question{q.project ? ` · ${q.project}` : ""}{q.workerId ? ` · ${q.workerId}` : ""}{q.urgency !== "normal" ? ` · ${q.urgency}` : ""} · {clock(q.ts)}</p>
      <p className="dt-q__text">{q.question}</p>
      {answered ? (
        <p className="dt-q__answer">└ Answered{q.by === "aetheris" ? " by Aetheris" : ""}: {q.answer}</p>
      ) : (
        <>
          <div className="dt-q__opts">
            {q.options.length ? (
              q.options.map((o, i) => (
                <button key={`${i}:${o}`} type="button" className="dt-q__opt" data-chosen={chosen === i + 1 || undefined} disabled={busy} onClick={() => void send(optionAnswer(q.options, i))}>
                  <span className="dt-q__key">{i + 1}</span>{o}
                </button>
              ))
            ) : (
              <button type="button" className="dt-q__opt dt-q__opt--rec" disabled={busy} onClick={() => void send(RECOMMENDATION)} title={`Answers "${RECOMMENDATION}"`}>
                Use the recommendation
              </button>
            )}
          </div>
          <form className="dt-q__form" onSubmit={(e) => { e.preventDefault(); typed(); }}>
            <span className="dt-gt" aria-hidden>&gt;</span>
            <input className="dt-q__input" placeholder={q.options.length ? "Or type an answer, Enter to send" : "Or type your own answer, Enter to send"} value={text} onChange={(e) => (setText(e.target.value), setError(""))} aria-label="Answer" />
            <button type="submit" className="dk-btn" disabled={busy || !text.trim()}>Send</button>
          </form>
          {keys && q.options.length ? (
            <p className="dt-q__hint">
              {chosen ? `Enter (or ${chosen} again) to send "${q.options[chosen - 1]}" · Esc to cancel` : `Press ${q.options.length > 1 ? `1–${Math.min(9, q.options.length)}` : "1"} to choose`}
            </p>
          ) : null}
          {error ? <p className="err" role="alert">{error}</p> : null}
        </>
      )}
    </section>
  );
}

/** One timeline item in the workspace's terminal style. */
export function TranscriptItem({ item, thread, who, receipt, act, onAnswer, canInterrupt, keysFor, repeat, chosen }: { item: Item; repeat?: Repeated; chosen?: number | null; thread: string; who: string; receipt?: Receipt; act: ReceiptActions; onAnswer: (qid: string, text: string) => Promise<{ ok: boolean; data: Record<string, unknown> }>; canInterrupt: boolean; keysFor: string | null }) {
  const guestMode = useMode().guest;
  const viewer = guestMode?.me;
  switch (item.type) {
    case "turn":
      return <TurnView turn={item.turn} messages={item.messages} who={item.turn.actor === "aetheris" && thread !== "main" ? "Aetheris" : undefined} thread={thread} canInterrupt={canInterrupt} />;
    case "question":
      return <QuestionBlock q={item.question} onAnswer={onAnswer} keys={keysFor === item.question.qid} chosen={keysFor === item.question.qid ? chosen ?? null : null} />;
    case "notice":
      return <p className="dt-notice" data-level={item.notice.level}>※ {item.notice.text} <span className="dt-notice__time">{clock(item.notice.ts)}</span></p>;
    case "message": {
      const m = item.message;
      const gv = guestMode ? { guest: guestMode.me, id: guestMode.id, addresses: guestMode.addresses } : null;
      const others = fromOthersFor(m, gv);
      const tag = toTag(m, gv);
      if (m.role === "user" && others) {
        return (
          <div className="dt-delivery" data-actor={m.actorType}>
            <Said m={m} who={senderLabel(m)} to={tag} />
          </div>
        );
      }
      if (m.role === "user") {
        // the guest's own AI: labelled, so the guest can tell its messages from their own
        const from = m.actorType === "guest_agent" ? ownLabel(m) : m.source === "aetheris" ? "Aetheris → worker" : m.source && m.source !== "app" ? `via ${m.source}` : "";
        return (
          <div className="dt-user" data-pending={m.pending || undefined} data-failed={m.failed || undefined}>
            <div className="dt-user__row">
              <span className="dt-gt" aria-hidden>&gt;</span>
              <div className="dt-user__text">{m.text}</div>
              <span className="dt-user__meta">{tag ? <><span className="dt-to" data-you={tag === "to you" || undefined}>{tag}</span> </> : null}{from ? `${from} · ` : ""}{clock(m.ts)}</span>
            </div>
            <div className="dt-user__extra">
              <ImageStrip images={m.attachments ?? []} />
              {receipt ? <ReceiptLine r={receipt} clientId={m.clientId} text={m.text} act={act} /> : null}
            </div>
          </div>
        );
      }
      if (m.role === "system") {
        return (
          <details className="dt-sys">
            <summary className="dt-who">※ {m.source === "events" ? "Worker events" : "System"} · {repeatStamp(m.ts, repeat, clock)} · <span className="dt-sys__preview">{systemPreview(m.text)}</span></summary>
            <Markdown text={m.text} />
            <ImageStrip images={m.attachments ?? []} />
          </details>
        );
      }
      return (
        <div data-urgency={m.urgency && m.urgency !== "normal" && m.urgency !== "low" ? m.urgency : undefined} className="dt-delivery">
          <Said m={m} to={tag} who={`${m.senderTag ? (viewer ? m.senderTag.replace(/ \(agent\)$/, "") : m.senderTag) : m.source === "worker" ? who : "Aetheris"}${m.urgency && m.urgency !== "normal" && m.urgency !== "low" ? ` · ${m.urgency}` : ""}`} />
        </div>
      );
    }
  }
}
