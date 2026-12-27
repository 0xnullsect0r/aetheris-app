// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
/**
 * Question answers (lib/answers.ts): owner answers recorded as "?", "/", "K", "n" were stray shortcut keys typed into a
 * focused question input and sent with Enter. A tapped option sends its full text, a typed answer what was typed, a
 * lone key nothing; a question without options offers "Use the recommendation".
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { answerProblem, optionAnswer, RECOMMENDATION, typedAnswer } from "@/lib/answers";
import { QuestionCard } from "@/components/chat/QuestionCard";
import type { Question } from "@/lib/timeline";

const OPTS = ["The owner buys it and drops it in", "Use a different model the owner already owns", "Hold the shell for now"];

describe("typed answers", () => {
  it("never sends a lone key, punctuation or blank (the junk seen live)", () => {
    for (const junk of ["?", "/", "K", "n", "k", " ? ", "", "   ", "??", "/?", "…"]) {
      expect(typedAnswer(junk, OPTS), JSON.stringify(junk)).toBeNull();
      expect(typedAnswer(junk, []), JSON.stringify(junk)).toBeNull();
      expect(answerProblem(junk, OPTS)).toBeTruthy();
    }
  });
  it("sends what was typed, trimmed", () => {
    expect(typedAnswer("  Fix the flaky test first ", [])).toBe("Fix the flaky test first");
    expect(typedAnswer("no", [])).toBe("no");
    expect(typedAnswer("ok", OPTS)).toBe("ok");
    expect(typedAnswer("Hold the shell for now", OPTS)).toBe("Hold the shell for now");
  });
  it("lets a bare option number through only when there is such an option (the backend maps it)", () => {
    expect(typedAnswer("2", OPTS)).toBe("2");
    expect(typedAnswer("#3", OPTS)).toBe("#3");
    expect(typedAnswer("4", OPTS)).toBeNull();
    expect(typedAnswer("1", [])).toBeNull();
    expect(typedAnswer("12", [])).toBe("12");
  });
});

describe("option answers", () => {
  it("is exactly the option's full text", () => {
    OPTS.forEach((o, i) => expect(optionAnswer(OPTS, i)).toBe(o));
    expect(optionAnswer([" spaced option "], 0)).toBe(" spaced option ");
  });
  it("is nothing for an index that isn't an option (a stale keyboard pick)", () => {
    expect(optionAnswer(OPTS, 3)).toBeNull();
    expect(optionAnswer(OPTS, -1)).toBeNull();
    expect(optionAnswer([], 0)).toBeNull();
    expect(optionAnswer(["   "], 0)).toBeNull();
  });
});

describe("QuestionCard", () => {
  const q = (options: string[]): Question => ({ qid: "q1", question: "Which model?", options, urgency: "normal", ts: 1, answer: null } as unknown as Question);
  const onAnswer = async () => ({ ok: true, data: {} });
  it("offers Use the recommendation and a free-text field for a question without options", () => {
    const html = renderToStaticMarkup(createElement(QuestionCard, { q: q([]), onAnswer }));
    expect(html).toContain("Use the recommendation");
    expect(html).toContain(RECOMMENDATION.replace(".", ""));
    expect(html).toContain('aria-label="Answer"');
  });
  it("shows every option in full (no recommendation button) for a question with options", () => {
    const html = renderToStaticMarkup(createElement(QuestionCard, { q: q(OPTS), onAnswer }));
    for (const o of OPTS) expect(html).toContain(`>${o}</button>`);
    expect(html).not.toContain("Use the recommendation");
  });
  it("sends the recommendation as the exact text", () => {
    expect(RECOMMENDATION).toBe("Go with your recommendation.");
  });
});
