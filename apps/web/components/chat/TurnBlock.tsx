// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useEffect, useRef, useState } from "react";
import { tickPeriod, useQuiet } from "@/lib/quiet";
import { ImageStrip } from "@/components/chat/Images";
import { Markdown } from "@/components/chat/Markdown";
import { stallText } from "@/lib/receipts";
import { bashCommand, fmtSeconds, gerundAt, liveCounts, nestSteps, toolLine, turnSummary, type Message, type Step, type ToolStep, type Turn } from "@/lib/timeline";

/** Claude Code's spinner glyphs. */
export const FRAMES = ["·", "✢", "✳", "✶", "✻", "✽", "✻", "✶", "✳", "✢"];

/** A re-render every `ms` while active, for spinners and elapsed times. Never faster than 200 ms; 1 s
 *  while nobody is looking, none while the tab is hidden (lib/quiet.ts). Keep it in small leaf
 *  components: everything under the caller re-renders on each tick. */
export function useTicker(active: boolean, ms: number) {
  const [n, setN] = useState(0);
  const period = tickPeriod(Math.max(ms, 200), useQuiet());
  useEffect(() => {
    if (!active || !period) return;
    const t = setInterval(() => setN((x) => x + 1), period);
    return () => clearInterval(t);
  }, [active, period]);
  return n;
}

const KIND_LABEL: Record<ToolStep["kind"], string> = { bash: "Bash", tool: "Tool", mcp: "MCP", agent: "Agent" };

function StepRow({ step, nested }: { step: Step; nested: Step[] }) {
  const [open, setOpen] = useState(false);
  if (step.type === "thinking") {
    return (
      <div>
        <button type="button" className="step__head" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="step__kind" data-kind="thinking">thinking</span>
          <span className="step__line">{step.text.split("\n")[0].slice(0, 160) || "…"}</span>
        </button>
        {open ? <div className="step__thinking">{step.text}</div> : null}
      </div>
    );
  }
  const cmd = bashCommand(step);
  const name = step.kind === "bash" ? "Bash" : step.name.replace(/^mcp__([^_]+)__/, "$1 · ");
  return (
    <div>
      <button type="button" className="step__head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="step__kind" data-kind={step.kind} title={KIND_LABEL[step.kind]}>{name}</span>
        <span className="step__line">{toolLine(step)}</span>
        {step.result?.isError ? <span className="step__err">error</span> : null}
        {!step.result ? <span className="step__err" style={{ color: "var(--label)" }}>…</span> : null}
      </button>
      {open ? (
        <div className="step__body">
          {cmd != null ? (
            <div className="term"><span className="term__prompt">$ </span>{cmd}</div>
          ) : (
            <div>
              <p className="term__label">Input</p>
              <div className="term">{JSON.stringify(step.input, null, 2)}</div>
            </div>
          )}
          {step.result ? (
            <div>
              <p className="term__label">{step.result.isError ? "Error" : "Output"}{step.result.truncated ? " (cut)" : ""}</p>
              <div className={`term ${step.result.isError ? "term--err" : "term--out"}`}>{step.result.output || "(no output)"}</div>
              <ImageStrip images={step.result.attachments ?? []} compact />
            </div>
          ) : (
            <p className="term__label">Running…</p>
          )}
        </div>
      ) : null}
      {nested.length ? (
        <div className="children">
          {nested.map((c, i) => <StepRow key={c.type === "tool" ? c.callId : `t${i}`} step={c} nested={[]} />)}
        </div>
      ) : null}
    </div>
  );
}

/**
 * One turn, the way Claude Code shows it: a spinner while it runs (with the live thinking behind
 * a toggle), then one line — "Thought for 12 s, ran 3 tool calls and 1 bash script" — that opens
 * the whole timeline on tap. Then the turn's messages.
 */
export function TurnBlock({ turn, messages, showThinking, who }: { turn: Turn; messages: Message[]; showThinking: boolean; who: string }) {
  const running = !turn.end;
  // A turn with no new events for 2 min stops claiming progress (lib/receipts.ts).
  const [open, setOpen] = useState(false);
  const [thinkOpen, setThinkOpen] = useState(showThinking);
  const liveRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (liveRef.current) liveRef.current.scrollTop = liveRef.current.scrollHeight;
  }, [turn.liveThinking]);

  const counts = liveCounts(turn);
  const tree = nestSteps(turn.steps);
  const hasSteps = turn.steps.length > 0;

  return (
    <div className="turn">
      <div className="activity">
        {running ? (
          <>
            <button type="button" className="activity__row" aria-expanded={thinkOpen} onClick={() => setThinkOpen(!thinkOpen)} aria-label="Show thinking">
              <RunningRow turn={turn} steps={counts.toolCalls + counts.bashCalls} />
              <span className="activity__chev" aria-hidden>›</span>
            </button>
            {thinkOpen ? (
              <div className="thinking-live" ref={liveRef} aria-live="off">
                {turn.liveThinking || (turn.steps.filter((s) => s.type === "thinking").at(-1) as { text?: string } | undefined)?.text || "Waiting for thoughts…"}
              </div>
            ) : null}
            {hasSteps ? (
              <div className="steps">
                {tree.slice(-4).map((n, i) => <StepRow key={n.step.type === "tool" ? n.step.callId : `t${i}`} step={n.step} nested={n.children} />)}
              </div>
            ) : null}
          </>
        ) : (
          <>
            <button type="button" className="activity__row" aria-expanded={open} onClick={() => setOpen(!open)} disabled={!hasSteps}>
              <span className="activity__chev" aria-hidden>{hasSteps ? "›" : "·"}</span>
              <span>{turnSummary(turn.end!)}</span>
            </button>
            {open && hasSteps ? (
              <div className="steps">
                {tree.map((n, i) => <StepRow key={n.step.type === "tool" ? n.step.callId : `t${i}`} step={n.step} nested={n.children} />)}
              </div>
            ) : null}
          </>
        )}
      </div>
      {messages.map((m) => (
        <div key={m.key} className="msg">
          <div className="msg__label">
            <span className="msg__who">{who}</span>
            <span className="msg__time">{clock(m.ts)}</span>
          </div>
          {m.text ? <Markdown text={m.text} /> : null}
          <ImageStrip images={m.attachments ?? []} />
        </div>
      ))}
      {turn.liveText ? (
        <div className="msg">
          <div className="msg__label"><span className="msg__who">{who}</span></div>
          <Markdown text={turn.liveText} streaming />
        </div>
      ) : null}
    </div>
  );
}

/** The live part of a running turn's row (spinner, gerund, elapsed): the only thing that ticks. */
function RunningRow({ turn, steps }: { turn: Turn; steps: number }) {
  const stalled = stallText({ lastTs: turn.lastTs, openTool: turn.steps.some((s) => s.type === "tool" && !s.result) }, Date.now() / 1000);
  const tick = useTicker(true, stalled ? 5000 : 120);
  const elapsed = Math.max(0, Date.now() / 1000 - turn.started);
  return (
    <>
      <span className="spin" aria-hidden>{stalled ? "·" : FRAMES[tick % FRAMES.length]}</span>
      <span className="working" data-stalled={stalled ? "" : undefined}>{stalled ?? `${gerundAt(elapsed)}…`}</span>
      <span className="working__time">
        ({fmtSeconds(elapsed)}
        {steps ? ` · ${steps} ${steps === 1 ? "step" : "steps"}` : ""}
        {turn.label ? ` · ${turn.label}` : ""})
      </span>
    </>
  );
}

/**
 * The working row without a turn: the worker is running but this timeline holds no open turn (it
 * started before the replay window, or turn_start was missed). Spinner and the worker's own
 * activity line; the real turn replaces it as soon as its events arrive.
 */
export function LiveWorkingRow({ activity, label }: { activity: string; label: string }) {
  const tick = useTicker(true, 120);
  const [since] = useState(() => Date.now() / 1000);
  const elapsed = Math.max(0, Date.now() / 1000 - since);
  return (
    <div className="turn" data-live-row>
      <div className="activity">
        <div className="activity__row" role="status" aria-label={`Working${activity ? `: ${activity}` : ""}`}>
          <span className="spin" aria-hidden>{FRAMES[tick % FRAMES.length]}</span>
          <span className="working">{gerundAt(elapsed)}…</span>
          {label ? <span className="working__time">({label})</span> : null}
        </div>
        {activity ? <p className="activity__now">{activity}</p> : null}
      </div>
    </div>
  );
}

export const clock = (ts: number) => new Date(ts * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
