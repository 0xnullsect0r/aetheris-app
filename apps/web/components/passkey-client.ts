// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { browserSupportsWebAuthn, startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { postJson } from "@/components/api";

export const passkeysSupported = () => typeof window !== "undefined" && browserSupportsWebAuthn();

export function passkeyError(e: unknown): string {
  const name = e instanceof Error ? e.name : "";
  if (name === "NotAllowedError" || name === "AbortError") return "The passkey prompt was closed or timed out.";
  if (name === "InvalidStateError") return "This device already has a passkey for this instance.";
  if (name === "SecurityError") return "Passkeys don't work on this address. Open the site at its normal address.";
  return "The passkey didn't work. Try again.";
}

/** Signs in with a passkey: "login" (alone) or "second" (after the password). */
export async function passkeySignIn(purpose: "login" | "second"): Promise<{ ok: true } | { error: string; restart?: boolean }> {
  const o = await postJson("/api/auth/passkey/options", { purpose });
  if (!o.ok) return { error: String(o.data.error ?? "Couldn't start the passkey."), restart: o.data.restart === true };
  let response;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    response = await startAuthentication({ optionsJSON: o.data.options as any });
  } catch (e) {
    return { error: passkeyError(e) };
  }
  const v = await postJson("/api/auth/passkey/verify", { purpose, response });
  return v.ok ? { ok: true } : { error: String(v.data.error ?? "That passkey didn't work."), restart: v.data.restart === true };
}

/** Adds a passkey. `auth`: the password (and code) — or `fresh` right after setup. */
export async function addPasskey(name: string, auth: { password?: string; code?: string; fresh?: boolean }): Promise<{ ok: true; recoveryCodes?: string[] } | { error: string }> {
  const o = await postJson("/api/account/passkeys", { step: "options", ...auth });
  if (!o.ok) return { error: String(o.data.error ?? "Couldn't start.") };
  let response;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    response = await startRegistration({ optionsJSON: o.data.options as any });
  } catch (e) {
    return { error: passkeyError(e) };
  }
  const r = await postJson("/api/account/passkeys", { step: "finish", name, response });
  if (!r.ok) return { error: String(r.data.error ?? "Couldn't save the passkey.") };
  return { ok: true, recoveryCodes: r.data.recoveryCodes as string[] | undefined };
}

/**
 * Sets a device's scopes. Granting exec or context asks for a passkey (purpose "reauth"), or the
 * password and code when the instance has no passkey yet.
 */
export async function setDeviceScopes(id: number, scopes: string[], sensitive: boolean, auth: { password?: string; code?: string }): Promise<{ ok: true } | { error: string }> {
  let response: unknown;
  if (sensitive) {
    const o = await postJson("/api/devices", { action: "reauth-options" });
    if (!o.ok) return { error: String(o.data.error ?? "Couldn't start the passkey.") };
    if (!o.data.password) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        response = await startAuthentication({ optionsJSON: o.data.options as any });
      } catch (e) {
        return { error: passkeyError(e) };
      }
    } else if (!auth.password) return { error: "Enter your password above first (this instance has no passkey)." };
  }
  const r = await postJson("/api/devices", { action: "scopes", id, scopes, ...(response ? { response } : auth) });
  return r.ok ? { ok: true } : { error: String(r.data.error ?? "Couldn't change that.") };
}
