// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import Link from "next/link";
import { BackIcon } from "@/components/icons";
import { GuestsAdmin } from "@/components/settings/GuestsAdmin";
import { pageOwner } from "@/lib/auth";
import { adminState } from "@/lib/guest-admin";

export const metadata = { title: "Guests & groups" };

export default async function GuestsPage() {
  await pageOwner();
  return (
    <main className="page">
      <Link className="icon-btn mb-6" href="/settings" data-variant="ghost"><BackIcon /> Settings</Link>
      <h1 className="h2 mb-2">Guests &amp; groups</h1>
      <p className="text-paper mb-6">Invite people to talk to some of your agents. Each group has one shared room; guests see only their rooms, and nothing they write counts as your approval.</p>
      <GuestsAdmin initial={await adminState()} />
    </main>
  );
}
