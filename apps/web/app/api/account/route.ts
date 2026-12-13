// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { z } from "zod";
import { isResponse, requireOwner } from "@/lib/auth";
import { audit } from "@/lib/db";
import { bumpEpoch, changePassword, issueSession, passkeyCount, recoveryLeft, renameOwner, totpOn } from "@/lib/owner";
import { listPasskeys } from "@/lib/passkeys";
import { passwordProblem } from "@/lib/passwords";
import { clientKey } from "@/lib/ratelimit";
import { reauth } from "@/lib/reauth";

export const runtime = "nodejs";

export async function GET() {
  const o = await requireOwner();
  if (isResponse(o)) return o;
  return NextResponse.json({ name: o.name, totp: totpOn(), passkeys: listPasskeys(), recoveryLeft: passkeyCount() || totpOn() ? recoveryLeft() : null });
}

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("rename"), name: z.string().trim().min(1).max(60) }),
  z.object({ action: z.literal("password"), password: z.string().max(1024), code: z.string().max(40).optional(), newPassword: z.string().max(1024) }),
  z.object({ action: z.literal("signout-everywhere") }),
]);

export async function POST(req: Request) {
  const o = await requireOwner();
  if (isResponse(o)) return o;
  const ip = clientKey(req);
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  const b = p.data;
  if (b.action === "rename") {
    renameOwner(b.name);
    return NextResponse.json({ ok: true });
  }
  if (b.action === "password") {
    const denied = await reauth({ password: b.password, code: b.code }, ip, "password");
    if (denied) return denied;
    const problem = passwordProblem(b.newPassword);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    await changePassword(b.newPassword);
    audit("account.password", "", ip);
    return issueSession(NextResponse.json({ ok: true }));
  }
  bumpEpoch();
  audit("account.signout_everywhere", "", ip);
  return issueSession(NextResponse.json({ ok: true }));
}
