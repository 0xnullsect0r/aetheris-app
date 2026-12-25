// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import QRCode from "qrcode";
import { z } from "zod";
import { actorOf, isResponse, requireAdmin } from "@/lib/auth";
import { audit } from "@/lib/db";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { cookieFrom } from "@/lib/auth-flow";
import { createPairCode, getDevice, listDevicesWithPresence, revokeDevice, setExpiry, setScopes } from "@/lib/devices";
import { authenticationOptions, CHALLENGE_COOKIE, challengeCookie, finishAuthentication, listPasskeys, takeChallenge } from "@/lib/passkeys";
import { reauth } from "@/lib/reauth";
import { KINDS, SCOPES, SENSITIVE } from "@/lib/scopes";
import { publicUrl } from "@/lib/public-url";
import { clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";

/** The owner in a browser, or a device with the `admin` scope (lib/auth.ts requireAdmin). */
export async function GET(req: Request) {
  const o = await requireAdmin(req);
  if (isResponse(o)) return o;
  return NextResponse.json({ devices: listDevicesWithPresence() });
}

const TTL = z.number().int().min(1).max(3650).nullable().optional();
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("pair"), name: z.string().trim().max(80).optional(), kind: z.enum(KINDS).optional(), ttlDays: TTL }),
  z.object({ action: z.literal("revoke"), id: z.number().int().positive() }),
  z.object({ action: z.literal("expiry"), id: z.number().int().positive(), ttlDays: TTL }),
  // Granting exec or context: first "reauth-options" (passkey options, or {password: true} without a passkey),
  // then "scopes" with the passkey's response (or the password and code).
  z.object({ action: z.literal("reauth-options") }),
  z.object({
    action: z.literal("scopes"),
    id: z.number().int().positive(),
    scopes: z.array(z.enum(SCOPES)).max(SCOPES.length),
    response: z.record(z.string(), z.unknown()).optional(),
    password: z.string().max(1024).optional(),
    code: z.string().max(40).optional(),
  }),
]);

/**
 * A pairing code (with its aetheris://pair link and QR) for a phone or a desktop, revoking a device, its
 * expiry, and its scopes (SENSITIVE ones need a passkey: docs/protocol.md, "Devices"). A device with `admin` may do
 * all of it except add a SENSITIVE scope (to any device, itself included): only the owner's browser can re-authenticate.
 */
export async function POST(req: Request) {
  const o = await requireAdmin(req);
  if (isResponse(o)) return o;
  const who = { actor: actorOf(o) };
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  const ip = clientKey(req);
  const b = p.data;
  if (b.action === "revoke") {
    const ok = revokeDevice(b.id);
    if (ok) audit("device.revoked", String(b.id), ip, who);
    return NextResponse.json({ ok });
  }
  if (b.action === "expiry") {
    // From a device (admin): an expiry may only get shorter, never longer or removed, so no token can make itself
    // or another one live longer than the owner set it.
    if (o.kind === "device") {
      const cur = getDevice(b.id)?.expires_at ?? null;
      const next = b.ttlDays ? Math.floor(Date.now() / 1000) + Math.round(b.ttlDays * 86400) : null;
      if (next == null || (cur != null && next > cur)) {
        audit("device.expiry_refused", `${b.id}: ${b.ttlDays ?? "never"} (from a device: only shorter)`, ip, who);
        return NextResponse.json({ error: "From a device an expiry can only be made shorter. Lengthen it on the website." }, { status: 403 });
      }
    }
    const ok = setExpiry(b.id, b.ttlDays ?? null);
    if (ok) audit("device.expiry", `${b.id}: ${b.ttlDays ?? "never"}`, ip, who);
    return NextResponse.json({ ok, device: getDevice(b.id) });
  }
  if (b.action === "reauth-options") {
    if (!listPasskeys().length) return NextResponse.json({ password: true });
    const { options, cookie } = await authenticationOptions(req, "reauth");
    const res = NextResponse.json({ options });
    res.cookies.set(challengeCookie(cookie));
    return res;
  }
  if (b.action === "scopes") {
    const d = getDevice(b.id);
    if (!d) return NextResponse.json({ error: "No such device." }, { status: 404 });
    const adding = b.scopes.filter((x) => !d.scopes.includes(x));
    if (adding.some((x) => SENSITIVE.includes(x))) {
      // Never from a device: no passkey there, and the owner's password must not turn a token into more power.
      if (o.kind === "device") {
        audit("auth.reauth_failed", `device.scopes ${b.id} (from a device)`, ip, who);
        return NextResponse.json({ error: "Grant that on the website, with your passkey.", reauth: true }, { status: 403 });
      }
      // A fresh passkey assertion, made for this (purpose "reauth"); the password only without a passkey.
      if (listPasskeys().length) {
        const ch = await takeChallenge(cookieFrom(req, CHALLENGE_COOKIE), "reauth");
        const ok = ch && b.response && (await finishAuthentication(req, ch.challenge, b.response as unknown as AuthenticationResponseJSON));
        if (!ok) {
          audit("auth.reauth_failed", `device.scopes ${b.id}`, ip, who);
          return NextResponse.json({ error: "Confirm with your passkey to grant that.", reauth: true }, { status: 403 });
        }
      } else {
        const denied = await reauth({ password: b.password, code: b.code }, ip, `device.scopes ${b.id}`);
        if (denied) return denied;
      }
    }
    setScopes(b.id, b.scopes);
    audit("device.scopes", `${d.name}: ${b.scopes.join(" ") || "(none)"}`, ip, who);
    return NextResponse.json({ ok: true, device: getDevice(b.id) });
  }
  const kind = b.kind ?? "android";
  const name = b.name || (kind === "desktop" ? "Desktop" : "Phone");
  const { code, expiresAt } = createPairCode(name, null, { kind, ttlDays: b.ttlDays ?? null });
  audit("device.pair_code", `${name} (${kind})`, ip, who);
  const link = `aetheris://pair?${new URLSearchParams({ server: publicUrl(req), code })}`;
  const svg = await QRCode.toString(link, { type: "svg", margin: 2, errorCorrectionLevel: "M" });
  return NextResponse.json({ code, expiresAt, link, svg });
}
