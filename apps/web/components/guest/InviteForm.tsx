// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useEffect, useState } from "react";
import { postJson } from "@/components/api";
import { passkeysSupported } from "@/components/passkey-client";
import { guestAddPasskey } from "@/components/guest/guest-auth-client";

/**
 * An invite link: accept it (signs in), then add a passkey (Face ID / Touch ID; iCloud Keychain on an iPhone) or,
 * if that doesn't work or isn't wanted, a password.
 */
export function InviteForm({ token, name }: { token: string; name: string }) {
  const [step, setStep] = useState<"accept" | "credential" | "password">("accept");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pk, setPk] = useState(false);
  const [password, setPassword] = useState("");
  useEffect(() => setPk(passkeysSupported()), []);

  async function accept() {
    setBusy(true);
    setError("");
    const r = await postJson("/api/g/auth/invite", { token, accept: true });
    setBusy(false);
    if (!r.ok) return setError(String(r.data.error ?? "That didn't work."));
    setStep(pk ? "credential" : "password");
  }

  async function passkey() {
    setBusy(true);
    setError("");
    const r = await guestAddPasskey();
    setBusy(false);
    if ("ok" in r) return location.assign("/g");
    setError(r.error + " You can set a password instead.");
  }

  async function savePassword(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const r = await postJson("/api/g/auth/password", { password });
    setBusy(false);
    if (r.ok) return location.assign("/g");
    setError(String(r.data.error ?? "That didn't work."));
  }

  if (step === "accept") {
    return (
      <>
        <p className="text-paper">Hi {name}. Accepting signs you in on this device; then you add a way to sign in again.</p>
        <button className="btn btn-primary" type="button" disabled={busy} onClick={accept}>Accept the invite</button>
        {error ? <p className="err" role="alert">{error}</p> : null}
      </>
    );
  }
  if (step === "credential") {
    return (
      <>
        <p className="text-paper">Add a passkey so you can sign in again with Face ID or Touch ID.</p>
        <button className="btn btn-primary" type="button" disabled={busy} onClick={passkey}>Add a passkey</button>
        <button className="btn btn-secondary" type="button" disabled={busy} onClick={() => setStep("password")}>Use a password instead</button>
        {error ? <p className="err" role="alert">{error}</p> : null}
      </>
    );
  }
  return (
    <form className="form" onSubmit={savePassword} noValidate>
      <div className="field">
        <label className="field__label" htmlFor="gpw">Choose a password (at least 10 characters)</label>
        <input id="gpw" className="field-input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </div>
      <p className="text-paper text-sm">You sign in with your name, {name}, and this password.</p>
      <button className="btn btn-primary" disabled={busy || password.length < 10}>Save and continue</button>
      {pk ? <button className="btn btn-secondary" type="button" disabled={busy} onClick={() => setStep("credential")}>Use a passkey instead</button> : null}
      {error ? <p className="err" role="alert">{error}</p> : null}
    </form>
  );
}
