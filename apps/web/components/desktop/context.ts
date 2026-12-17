// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { createContext, useContext } from "react";
import type { useAetheris } from "@/components/chat/useAetheris";

export type App = ReturnType<typeof useAetheris>;
export type ControlAction = "interrupt" | "stop" | "pause" | "resume" | "archive" | "unarchive";

/** What every transcript in the workspace reads: the view toggles and the inspector's selection. */
export interface Workspace {
  /** Hide the "└" output previews (the ⏺ lines stay). */
  toolsCollapsed: boolean;
  /** Finished turns collapsed to their summary; `epoch` changes on every "collapse/expand all". */
  turns: { collapsed: boolean; epoch: number };
  showThinking: boolean;
  /** The tool call shown in the inspector. */
  selected: { thread: string; callId: string } | null;
  selectTool: (thread: string, callId: string) => void;
  control: (thread: string, action: ControlAction) => Promise<void>;
}

export const WorkspaceContext = createContext<Workspace | null>(null);

export function useWorkspace(): Workspace {
  const w = useContext(WorkspaceContext);
  if (!w) throw new Error("useWorkspace outside the desktop workspace");
  return w;
}

/** The imperative side of a pane, for the workspace's keyboard handling. */
export interface PaneHandle {
  focusPrompt: () => void;
  promptText: () => string;
  promptFocused: () => boolean;
  /** First Esc in a non-empty prompt: show "Esc again to interrupt". */
  armEsc: () => void;
  scroll: (where: "top" | "bottom" | "up" | "down") => void;
  /** Selects option `n` (1-based) of the newest open question (the same number again sends it); false when there
   *  is none. A stray key never answers a question on its own. */
  pick: (n: number) => boolean;
  /** Sends the selected option (Enter); false when nothing is selected. */
  confirmPick: () => boolean;
  /** Clears the selection (Esc); false when nothing was selected. */
  cancelPick: () => boolean;
  /** The thread can be interrupted now (a project whose worker or turn is running). */
  canInterrupt: () => boolean;
}

/** "⌘" on Apple keyboards, "Ctrl" elsewhere. */
export const modKey = () => (typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl");
