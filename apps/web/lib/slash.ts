// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

/**
 * Slash commands of the desktop prompt box. "/pause" runs a command; "//text" sends "/text"
 * literally; anything that is not "/word" followed by a space or the end (a path like
 * "/home/x") is plain text. Pure.
 */

export interface SlashCommand {
  name: string;
  /** Argument placeholder shown in the menu, if it takes one. */
  arg?: string;
  hint: string;
  /** Only in a project thread. */
  project?: boolean;
}

export const SLASH_COMMANDS: SlashCommand[] = [
  { name: "interrupt", hint: "End the worker's current turn (the session stays)", project: true },
  { name: "pause", hint: "Pause this project", project: true },
  { name: "resume", hint: "Resume this project", project: true },
  { name: "archive", hint: "Archive this project (mark it done)", project: true },
  { name: "unarchive", hint: "Restore this archived project", project: true },
  { name: "ask", arg: "<text>", hint: "Ask Aetheris about this project instead of the worker", project: true },
  { name: "clear-draft", hint: "Empty the prompt box" },
  { name: "help", hint: "Keyboard shortcuts and commands" },
];

export type SlashParse =
  | { kind: "text"; text: string }
  | { kind: "command"; name: string; arg: string }
  | { kind: "unknown"; name: string };

export function parseSlash(input: string, project = true): SlashParse {
  const s = input.trim();
  if (s.startsWith("//")) return { kind: "text", text: s.slice(1) };
  const m = /^\/([a-z][a-z-]*)(?:\s+([\s\S]*))?$/i.exec(s);
  if (!m) return { kind: "text", text: s };
  const name = m[1].toLowerCase();
  const cmd = SLASH_COMMANDS.find((c) => c.name === name && (project || !c.project));
  if (!cmd) return { kind: "unknown", name };
  return { kind: "command", name, arg: (m[2] ?? "").trim() };
}

/**
 * The inline menu while the owner types a command name ("/pa" → pause): commands whose name
 * starts with what was typed, then those that contain it. Empty once a space follows the name.
 */
export function slashMenu(input: string, project: boolean): SlashCommand[] {
  if (!input.startsWith("/") || input.startsWith("//")) return [];
  const typed = input.slice(1);
  if (/\s/.test(typed) || !/^[a-z-]*$/i.test(typed)) return [];
  const q = typed.toLowerCase();
  const avail = SLASH_COMMANDS.filter((c) => project || !c.project);
  return [...avail.filter((c) => c.name.startsWith(q)), ...avail.filter((c) => !c.name.startsWith(q) && c.name.includes(q))];
}

/** What the prompt box holds after picking a command from the menu. */
export const completeSlash = (c: SlashCommand) => `/${c.name}${c.arg ? " " : ""}`;
