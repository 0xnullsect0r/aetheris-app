// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { isResponse, requireAdmin } from "@/lib/auth";
import { backendJson } from "@/lib/backend";
import { getOwner, recoveryLeft, totpOn } from "@/lib/owner";
import { listPasskeys } from "@/lib/passkeys";
import { publicUrl, version } from "@/lib/public-url";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The Settings page's server-side facts for the owner, or a device with `admin` (eDEX-DE): the same values
 * app/(app)/settings/page.tsx passes to <Settings>. Passkey ids and names only; never a secret.
 */
export async function GET(req: Request) {
  const c = await requireAdmin(req);
  if (isResponse(c)) return c;
  const info = await backendJson<{ version?: string; voice?: { tts?: boolean; provider?: string }; discord?: boolean }>("info");
  return NextResponse.json({
    url: publicUrl(req),
    owner: getOwner()?.name ?? "",
    version: version(),
    backend: info ? { version: info.version ?? "?", tts: !!info.voice?.tts, provider: info.voice?.provider ?? "", discord: !!info.discord } : null,
    passkeys: listPasskeys().map((p) => ({ id: p.id, name: p.name, created_at: p.created_at, last_used: p.last_used })),
    totp: totpOn(),
    recoveryLeft: recoveryLeft(),
  }, { headers: { "cache-control": "no-store" } });
}
