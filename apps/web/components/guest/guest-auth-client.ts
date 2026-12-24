// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { postJson } from "@/components/api";
import { passkeyError } from "@/components/passkey-client";

/** A guest adds a passkey to their account (signed in: right after the invite, or from Account). */
export async function guestAddPasskey(): Promise<{ ok: true } | { error: string }> {
  const o = await postJson("/api/g/auth/passkey/register-options", {});
  if (!o.ok) return { error: String(o.data.error ?? "Couldn't start the passkey.") };
  let response;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    response = await startRegistration({ optionsJSON: o.data.options as any });
  } catch (e) {
    return { error: passkeyError(e) };
  }
  const r = await postJson("/api/g/auth/passkey/register", { response });
  return r.ok ? { ok: true } : { error: String(r.data.error ?? "Couldn't save the passkey.") };
}

export async function guestPasskeySignIn(): Promise<{ ok: true } | { error: string }> {
  const o = await postJson("/api/g/auth/passkey/options", {});
  if (!o.ok) return { error: String(o.data.error ?? "Couldn't start the passkey.") };
  let response;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    response = await startAuthentication({ optionsJSON: o.data.options as any });
  } catch (e) {
    return { error: passkeyError(e) };
  }
  const r = await postJson("/api/g/auth/passkey/login", { response });
  return r.ok ? { ok: true } : { error: String(r.data.error ?? "That passkey didn't work.") };
}
