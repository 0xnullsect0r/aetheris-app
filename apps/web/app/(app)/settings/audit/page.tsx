// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import Link from "next/link";
import { BackIcon } from "@/components/icons";
import { AuditLog } from "@/components/settings/AuditLog";
import { pageOwner } from "@/lib/auth";
import { guestAgents } from "@/lib/grants";
import { listGuests } from "@/lib/guests";

export const metadata = { title: "Audit" };

export default async function AuditPage() {
  await pageOwner();
  return (
    <main className="page">
      <Link className="icon-btn mb-6" href="/settings" data-variant="ghost"><BackIcon /> Settings</Link>
      <h1 className="h2 mb-2">Audit</h1>
      <p className="text-paper mb-6">Sign-ins, guests and the agents they may use, permissions, guest messages (their length, not the text), approvals, blocked actions, redactions and rate limits. Entries marked ·b come from the orchestrator.</p>
      <AuditLog guests={listGuests().map((g) => ({ id: g.id, name: g.name }))} agents={[...new Set(listGuests().flatMap((g) => guestAgents(g.id)))].sort().map((p) => ({ id: p, name: p }))} />
    </main>
  );
}
