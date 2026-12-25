// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { AuthFrame } from "@/components/AuthFrame";
import { InviteForm } from "@/components/guest/InviteForm";
import { guestAgents } from "@/lib/grants";
import { knownProjects } from "@/lib/guest-admin";
import { inviteGuest } from "@/lib/guests";
import { getOwner } from "@/lib/owner";

export const metadata = { title: "Invite" };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const g = inviteGuest(token);
  if (!g) {
    return (
      <AuthFrame title="This invite link doesn't work">
        <p className="text-paper">It has expired or was already used. Ask for a new one.</p>
        <a className="btn btn-secondary" href="/g/login">Sign in</a>
      </AuthFrame>
    );
  }
  const owner = getOwner()?.name || "The owner";
  const titles = new Map((await knownProjects()).map((p) => [p.project, p.title]));
  const agents = guestAgents(g.id).map((p) => titles.get(p) ?? p).join(", ");
  return (
    <AuthFrame title={`${owner} invited you`} sub={agents ? `To talk with: ${agents}` : undefined}>
      <InviteForm token={token} name={g.name} />
    </AuthFrame>
  );
}
