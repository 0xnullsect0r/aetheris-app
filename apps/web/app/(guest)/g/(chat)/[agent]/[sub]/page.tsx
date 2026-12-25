// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { redirect } from "next/navigation";

/** A link from the rooms era (/g/<group>/<agent>: bookmarks, old notifications) → that agent's thread (/g/<agent>). */
export default async function OldAgentLink({ params }: { params: Promise<{ sub: string }> }) {
  redirect(`/g/${encodeURIComponent(decodeURIComponent((await params).sub))}`);
}
