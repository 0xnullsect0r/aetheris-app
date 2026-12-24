// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { guestAuthenticationOptions } from "@/lib/guest-passkeys";
import { challengeCookie } from "@/lib/passkeys";
import { allowAttempt, clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";

/** Options for a guest's passkey sign-in (discoverable: the browser offers this site's passkeys). */
export async function POST(req: Request) {
  if (!allowAttempt(`gpkopt:${clientKey(req)}`, 30)) return NextResponse.json({ error: "Too many attempts. Wait a few minutes." }, { status: 429 });
  const { options, cookie } = await guestAuthenticationOptions(req);
  const res = NextResponse.json({ options });
  res.cookies.set(challengeCookie(cookie));
  return res;
}
