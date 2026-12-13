// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useState } from "react";
import type { Question } from "@/lib/timeline";

export function QuestionCard({ q, onAnswer }: { q: Question; onAnswer: (qid: string, text: string) => Promise<{ ok: boolean; data: Record<string, unknown> }> }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const answered = q.answer != null;

  async function go(a: string) {
    if (!a.trim()) return;
    setBusy(true);
    setError("");
    const r = await onAnswer(q.qid, a.trim());
    setBusy(false);
    if (!r.ok) setError(String(r.data.error ?? "Couldn't send the answer."));
  }

  return (
    <section className="question" data-answered={answered} aria-label="Question from a worker">
      <p className="eyebrow">Question{q.project ? ` · ${q.project}` : ""}{q.workerId ? ` · ${q.workerId}` : ""}{q.urgency !== "normal" ? ` · ${q.urgency}` : ""}</p>
      <p className="question__text">{q.question}</p>
      {answered ? (
        <p className="question__answer">Answered{q.by === "aetheris" ? " by Aetheris" : ""}: {q.answer}</p>
      ) : (
        <>
          {q.options.length ? (
            <div className="question__opts">
              {q.options.map((o, i) => (
                <button key={o} type="button" className={`btn ${i === 0 ? "btn-primary" : "btn-secondary"}`} disabled={busy} onClick={() => go(o)}>
                  {o}
                </button>
              ))}
            </div>
          ) : null}
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void go(text);
            }}
          >
            <input className="field-input flex-1" placeholder={q.options.length ? "Or write an answer" : "Your answer"} value={text} onChange={(e) => setText(e.target.value)} aria-label="Answer" />
            <button className="btn btn-secondary" disabled={busy || !text.trim()}>Answer</button>
          </form>
          {error ? <p className="err" role="alert">{error}</p> : null}
        </>
      )}
    </section>
  );
}
