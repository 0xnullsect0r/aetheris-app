// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { redirect } from "next/navigation";

/** A link from the rooms era (/g/<group>/<agent>: bookmarks, old notifications) → that agent's thread (/g/<agent>). */
export default async function OldAgentLink({ params }: { params: Promise<{ sub: string }> }) {
  const raw = (await params).sub;
  let sub = "";
  try {
    sub = decodeURIComponent(raw);
  } catch {
    // a malformed escape: no agent to go to
  }
  redirect(sub ? `/g/${encodeURIComponent(sub)}` : "/g");
}
