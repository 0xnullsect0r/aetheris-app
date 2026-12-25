// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { createContext, useContext } from "react";
import type { Attachment } from "@/lib/timeline";

/**
 * Who the workspace is for. The owner by default; a guest (docs/groups.md) gets the same components with only their
 * groups' agents (thread ids `<gid>/<project>`, links under /g), no main conversation, controls, slash commands,
 * usage or voice, their own uploads, and their messages shown as "You".
 */
export interface GuestMode {
  me: string;
  /** Each group: its agents, and its past conversations (agents that left it: read-only). */
  groups: { id: string; name: string; parent_id: string | null; agents: string[]; past?: string[] }[];
  uploader: (file: File) => Promise<Attachment>;
}
export interface Mode {
  guest: GuestMode | null;
  href: (id: string) => string;
  settingsHref: string;
}
export const OWNER_MODE: Mode = { guest: null, href: (id) => `/chat/${encodeURIComponent(id)}`, settingsHref: "/settings" };
export const ModeContext = createContext<Mode>(OWNER_MODE);
export const useMode = () => useContext(ModeContext);
