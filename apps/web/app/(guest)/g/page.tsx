// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { redirect } from "next/navigation";
import { AuthFrame } from "@/components/AuthFrame";
import { getGroup, guestGroupIds } from "@/lib/groups";
import { currentGuest } from "@/lib/guests";

export const metadata = { title: "Your rooms" };

/** The guest's home: their rooms (straight into the room when there's only one). */
export default async function GuestHome() {
  const s = await currentGuest();
  if (!s) redirect("/g/login");
  const groups = guestGroupIds(s.guest.id).map((id) => getGroup(id)).filter((g) => !!g);
  if (groups.length === 1) redirect(`/g/${groups[0].id}`);
  return (
    <AuthFrame title={`Hi ${s.guest.name}`} sub={groups.length ? "Your rooms" : "You aren't in any room yet."}>
      <ul className="grow-list">
        {groups.map((g) => (
          <li key={g.id}><a className="btn btn-secondary" href={`/g/${g.id}`}>{g.name}</a></li>
        ))}
      </ul>
    </AuthFrame>
  );
}
