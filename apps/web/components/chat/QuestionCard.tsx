// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useState } from "react";
import type { Question } from "@/lib/timeline";
import { answerProblem, optionAnswer, RECOMMENDATION } from "@/lib/answers";

export function QuestionCard({ q, onAnswer }: { q: Question; onAnswer: (qid: string, text: string) => Promise<{ ok: boolean; data: Record<string, unknown> }> }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const answered = q.answer != null;

  // `a` is sent exactly as given: an option's full text, the recommendation, or a checked typed answer.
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
    const problem = answerProblem(text, q.options);
    if (problem) return setError(problem);
    void send(text.trim());
  }

  return (
    <section className="question" data-answered={answered} aria-label="Question from a worker">
      <p className="eyebrow">Question{q.project ? ` · ${q.project}` : ""}{q.workerId ? ` · ${q.workerId}` : ""}{q.urgency !== "normal" ? ` · ${q.urgency}` : ""}</p>
      <p className="question__text">{q.question}</p>
      {answered ? (
        <p className="question__answer">Answered{q.by === "aetheris" ? " by Aetheris" : ""}: {q.answer}</p>
      ) : (
        <>
          <div className="question__opts">
            {q.options.length ? (
              q.options.map((o, i) => (
                <button key={`${i}:${o}`} type="button" className={`btn ${i === 0 ? "btn-primary" : "btn-secondary"}`} disabled={busy} onClick={() => void send(optionAnswer(q.options, i))}>
                  {o}
                </button>
              ))
            ) : (
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void send(RECOMMENDATION)} title={`Answers "${RECOMMENDATION}"`}>
                Use the recommendation
              </button>
            )}
          </div>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              typed();
            }}
          >
            <input className="field-input flex-1" placeholder={q.options.length ? "Or write an answer" : "Or write your own answer"} value={text} onChange={(e) => (setText(e.target.value), setError(""))} aria-label="Answer" />
            <button className="btn btn-secondary" disabled={busy || !text.trim()}>Answer</button>
          </form>
          {error ? <p className="err" role="alert">{error}</p> : null}
        </>
      )}
    </section>
  );
}
