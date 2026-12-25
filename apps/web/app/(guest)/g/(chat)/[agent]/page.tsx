// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { redirect } from "next/navigation";
import { isGranted } from "@/lib/grants";
import { currentGuest } from "@/lib/guests";

/**
 * One of the guest's agents' threads (the layout renders it). Anything else, like an old room link (/g/<group>), goes
 * to the guest's start page.
 */
export default async function AgentChat({ params }: { params: Promise<{ agent: string }> }) {
  const s = await currentGuest();
  const a = safeDecode((await params).agent);
  if (!s || !/^[^/]{1,120}$/.test(a) || !isGranted(s.guest.id, a)) redirect("/g");
  return null;
}

/** A malformed escape (/g/%25 arrives as "%") is no agent: the caller then goes to /g. */
function safeDecode(v: string): string {
  try {
    return decodeURIComponent(v);
  } catch {
    return "";
  }
}
