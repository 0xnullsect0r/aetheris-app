// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { z } from "zod";
import { isResponse, requireOwner } from "@/lib/auth";
import { audit } from "@/lib/db";
import { beginTotp, confirmTotp, disableTotp, newRecoveryCodes } from "@/lib/owner";
import { clientKey } from "@/lib/ratelimit";
import { reauth } from "@/lib/reauth";

export const runtime = "nodejs";

const Body = z.discriminatedUnion("step", [
  z.object({ step: z.literal("begin"), password: z.string().max(1024) }),
  z.object({ step: z.literal("confirm"), code: z.string().trim().max(20) }),
  z.object({ step: z.literal("disable"), password: z.string().max(1024), code: z.string().max(40).optional() }),
  z.object({ step: z.literal("recovery"), password: z.string().max(1024), code: z.string().max(40).optional() }),
]);

/** Authenticator app (TOTP): begin (password) → confirm (a code) → recovery codes; disable; new recovery codes. */
export async function POST(req: Request) {
  const o = await requireOwner();
  if (isResponse(o)) return o;
  const ip = clientKey(req);
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  const b = p.data;
  if (b.step === "confirm") {
    const codes = confirmTotp(b.code);
    if (!codes) return NextResponse.json({ error: "That code didn't work. Check the time on your phone and try the next one." }, { status: 400 });
    audit("account.totp_on", "", ip);
    return NextResponse.json({ ok: true, recoveryCodes: codes });
  }
  const denied = await reauth(b, ip, `totp.${b.step}`);
  if (denied) return denied;
  if (b.step === "begin") {
    const t = await beginTotp();
    return t ? NextResponse.json(t) : NextResponse.json({ error: "The authenticator app is already on." }, { status: 409 });
  }
  if (b.step === "recovery") return NextResponse.json({ ok: true, recoveryCodes: newRecoveryCodes() });
  disableTotp();
  audit("account.totp_off", "", ip);
  return NextResponse.json({ ok: true });
}
