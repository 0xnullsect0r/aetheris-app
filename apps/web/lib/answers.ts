// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

/**
 * What a question card sends as the answer (POST questions/<qid>/answer {"answer"}). Owner answers recorded as "?",
 * "/", "K" or "n" (2026-12-26) were stray keys: the desktop workspace's shortcuts ("?" the shortcut sheet, "/" the
 * prompt, "k"/"n" scrolling and the palette) typed into a focused question input, then Enter sent it. A tapped option
 * sends its full text exactly; a typed answer needs real words; a lone character is never sent.
 */

/** The answer the "Use the recommendation" button sends for a question without options. */
export const RECOMMENDATION = "Go with your recommendation.";

/** Why a typed answer can't be sent, or null when it can. A bare option number ("2") is fine: the backend maps it. */
export function answerProblem(text: string, options: string[] = []): string | null {
  const t = text.trim();
  if (!t) return "Write an answer first.";
  if (options.includes(t)) return null;
  const n = /^#?(\d{1,2})[.)]?$/.exec(t);
  if (n && options.length && Number(n[1]) >= 1 && Number(n[1]) <= options.length) return null;
  if ([...t].length < 2 || !/[\p{L}\p{N}]/u.test(t)) return options.length ? "Tap an option, or write a few words." : "Write a few words, or use the recommendation.";
  return null;
}

/** The text to send for a typed answer, or null when it must not be sent (see answerProblem). */
export function typedAnswer(text: string, options: string[] = []): string | null {
  return answerProblem(text, options) ? null : text.trim();
}

/** The text a tapped option sends: exactly the option (never trimmed, shortened or numbered). */
export function optionAnswer(options: string[], i: number): string | null {
  return Number.isInteger(i) && i >= 0 && i < options.length && options[i].trim() ? options[i] : null;
}
