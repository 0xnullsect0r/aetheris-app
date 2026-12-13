// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { cookieFrom } from "@/lib/auth-flow";
import { isResponse, requireOwner } from "@/lib/auth";
import { audit } from "@/lib/db";
import { newRecoveryCodes, recoveryLeft } from "@/lib/owner";
import { CHALLENGE_COOKIE, challengeCookie, finishRegistration, listPasskeys, registrationOptions, removePasskey, renamePasskey, takeChallenge } from "@/lib/passkeys";
import { clientKey } from "@/lib/ratelimit";
import { reauth } from "@/lib/reauth";

export const runtime = "nodejs";

const Body = z.discriminatedUnion("step", [
  z.object({ step: z.literal("options"), password: z.string().max(1024).optional(), code: z.string().max(40).optional(), fresh: z.boolean().optional() }),
  z.object({ step: z.literal("finish"), name: z.string().max(60).default("Passkey"), response: z.record(z.string(), z.unknown()) }),
  z.object({ step: z.literal("rename"), id: z.string().max(400), name: z.string().trim().min(1).max(60) }),
  z.object({ step: z.literal("remove"), id: z.string().max(400), password: z.string().max(1024).optional(), code: z.string().max(40).optional() }),
]);

/**
 * Passkeys of the owner. Adding one needs the password (and a code with TOTP on) — except right
 * after setup (`fresh`, within 10 minutes of the owner being created, before any passkey exists).
 */
export async function POST(req: Request) {
  const o = await requireOwner();
  if (isResponse(o)) return o;
  const ip = clientKey(req);
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  const b = p.data;
  if (b.step === "options") {
    const fresh = b.fresh && listPasskeys().length === 0 && Date.now() / 1000 - o.created_at < 600;
    if (!fresh) {
      const denied = await reauth(b, ip, "passkey.add");
      if (denied) return denied;
    }
    const { options, cookie } = await registrationOptions(req, o);
    const res = NextResponse.json({ options });
    res.cookies.set(challengeCookie(cookie));
    return res;
  }
  if (b.step === "finish") {
    const ch = await takeChallenge(cookieFrom(req, CHALLENGE_COOKIE), "register");
    if (!ch) return NextResponse.json({ error: "The passkey prompt timed out. Try again." }, { status: 401 });
    const first = listPasskeys().length === 0;
    const r = await finishRegistration(req, ch.challenge, b.response as unknown as RegistrationResponseJSON, b.name);
    if ("error" in r) return NextResponse.json(r, { status: 400 });
    audit("account.passkey_added", b.name, ip);
    // The first second factor comes with recovery codes (shown once).
    const recoveryCodes = first && recoveryLeft() === 0 ? newRecoveryCodes() : undefined;
    return NextResponse.json({ ok: true, recoveryCodes });
  }
  if (b.step === "rename") return NextResponse.json({ ok: renamePasskey(b.id, b.name) });
  const denied = await reauth(b, ip, "passkey.remove");
  if (denied) return denied;
  const ok = removePasskey(b.id);
  if (ok) audit("account.passkey_removed", "", ip);
  return NextResponse.json({ ok });
}
