// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { createContext, useContext } from "react";
import type { Recipient } from "@/lib/guest-threads";
import type { Attachment } from "@/lib/timeline";

/**
 * Who the workspace is for. The owner by default; a guest (docs/guests.md) gets the same components with only their
 * agents' threads (thread id = the agent key, links /g/<agent>), no main conversation, controls, slash commands,
 * usage or voice, their own uploads, and their messages shown as "You".
 */
export interface GuestMode {
  me: string;
  /** The guest's id (`guest.id`): their own and their AI's messages carry it (`guest_id`). */
  id?: string | number;
  /** The guest's own (person) address(es): a message naming one is tagged "to you". */
  addresses?: string[];
  uploader: (file: File) => Promise<Attachment>;
  /** Shown above their agents when the orchestrator can't list them ("backend update pending"). */
  notice?: string | null;
  /** Whether the orchestrator could list their agents ("pending": it is behind; lib/guest-view.ts). */
  backend?: "ok" | "pending" | "down";
  /** Whom a note in an agent's thread can be addressed to besides the agent (lib/guest-threads.ts recipients). */
  recipients?: (agent: string) => Recipient[];
}
export interface Mode {
  guest: GuestMode | null;
  href: (id: string) => string;
  settingsHref: string;
}
export const OWNER_MODE: Mode = { guest: null, href: (id) => `/chat/${encodeURIComponent(id)}`, settingsHref: "/settings" };
export const ModeContext = createContext<Mode>(OWNER_MODE);
export const useMode = () => useContext(ModeContext);
