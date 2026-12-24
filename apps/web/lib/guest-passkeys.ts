// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { all, now, one, run } from "@/lib/db";
import { getGuest, type Guest } from "@/lib/guests";
import { relyingParty, signChallenge } from "@/lib/passkeys";

/**
 * Guests' passkeys (docs/groups.md): their own table, so a guest's passkey can never sign in as the owner (the
 * owner's sign-in only looks in `passkeys`) and the owner's never as a guest. Platform authenticators with a
 * discoverable credential (iCloud Keychain on an iPhone), user verification preferred.
 */
const handle = (g: Pick<Guest, "id">) => new TextEncoder().encode(`aetheris-guest-${g.id}`);

export async function guestRegistrationOptions(req: Request, g: Guest) {
  const rp = relyingParty(req);
  const existing = all<{ id: string; transports: string }>("SELECT id, transports FROM guest_passkeys WHERE guest_id = ?", g.id);
  const options = await generateRegistrationOptions({
    rpName: rp.rpName,
    rpID: rp.rpID,
    userName: g.name,
    userDisplayName: g.name,
    userID: handle(g),
    attestationType: "none",
    excludeCredentials: existing.map((p) => ({ id: p.id, transports: p.transports ? p.transports.split(",") : undefined })),
    authenticatorSelection: { residentKey: "required", userVerification: "preferred", authenticatorAttachment: "platform" },
    supportedAlgorithmIDs: [-8, -7, -257],
  });
  return { options, cookie: await signChallenge(options.challenge, "guest-register") };
}

export async function finishGuestRegistration(req: Request, g: Guest, challenge: string, response: RegistrationResponseJSON): Promise<{ id: string } | { error: string }> {
  const rp = relyingParty(req);
  let v;
  try {
    v = await verifyRegistrationResponse({ response, expectedChallenge: challenge, expectedOrigin: rp.origins, expectedRPID: rp.rpID, requireUserVerification: false });
  } catch {
    return { error: "The passkey couldn't be checked. Try again." };
  }
  if (!v.verified) return { error: "The passkey couldn't be checked. Try again." };
  const c = v.registrationInfo.credential;
  if (one("SELECT 1 AS x FROM guest_passkeys WHERE id = ?", c.id) || one("SELECT 1 AS x FROM passkeys WHERE id = ?", c.id)) return { error: "That passkey is already registered." };
  run("INSERT INTO guest_passkeys (id, guest_id, public_key, counter, transports, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    c.id, g.id, Buffer.from(c.publicKey), c.counter, (c.transports ?? []).join(","), "Passkey", now());
  return { id: c.id };
}

export async function guestAuthenticationOptions(req: Request) {
  const rp = relyingParty(req);
  const options = await generateAuthenticationOptions({ rpID: rp.rpID, userVerification: "preferred" });
  return { options, cookie: await signChallenge(options.challenge, "guest-login") };
}

/** The active guest whose passkey this assertion is, or null. Counters must keep counting (clone check). */
export async function finishGuestAuthentication(req: Request, challenge: string, response: AuthenticationResponseJSON): Promise<Guest | null> {
  if (!response || typeof response.id !== "string") return null;
  const row = one<{ id: string; guest_id: number; public_key: Uint8Array; counter: number; transports: string }>(
    "SELECT id, guest_id, public_key, counter, transports FROM guest_passkeys WHERE id = ?", response.id);
  if (!row) return null;
  const g = getGuest(row.guest_id);
  if (!g || g.status !== "active") return null;
  const rp = relyingParty(req);
  try {
    const v = await verifyAuthenticationResponse({
      response, expectedChallenge: challenge, expectedOrigin: rp.origins, expectedRPID: rp.rpID, requireUserVerification: false,
      credential: { id: row.id, publicKey: new Uint8Array(row.public_key), counter: row.counter, transports: row.transports ? row.transports.split(",") : undefined },
    });
    if (!v.verified) return null;
    const n = v.authenticationInfo.newCounter;
    if (row.counter > 0 && n <= row.counter) return null;
    const ok = Number(run("UPDATE guest_passkeys SET counter = ?, last_used = ? WHERE id = ? AND counter = ?", n, now(), row.id, row.counter).changes) === 1;
    return ok ? g : null;
  } catch {
    return null;
  }
}
