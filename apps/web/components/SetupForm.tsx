// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useEffect, useState } from "react";
import { postJson } from "@/components/api";
import { addPasskey, passkeysSupported } from "@/components/passkey-client";

export function SetupForm({ needsToken }: { needsToken: boolean }) {
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<"account" | "passkey" | "codes">("account");
  const [codes, setCodes] = useState<string[]>([]);
  const [pk, setPk] = useState(false);
  useEffect(() => setPk(passkeysSupported()), []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const r = await postJson("/api/auth/setup", { name, password, token: needsToken ? token : undefined });
    setBusy(false);
    if (!r.ok) return setError(String(r.data.error ?? "That didn't work."));
    if (pk) setStep("passkey");
    else location.assign("/chat");
  }

  async function passkey() {
    setBusy(true);
    setError("");
    const r = await addPasskey("Passkey", { fresh: true });
    setBusy(false);
    if ("error" in r) return setError(r.error);
    if (r.recoveryCodes?.length) {
      setCodes(r.recoveryCodes);
      setStep("codes");
    } else location.assign("/chat");
  }

  if (step === "codes") {
    return (
      <>
        <p>Your passkey is saved. Keep these recovery codes somewhere safe: each one signs you in once if you lose the passkey.</p>
        <div className="codes" aria-label="Recovery codes">{codes.map((c) => <span key={c}>{c}</span>)}</div>
        <a className="btn btn-primary" href="/chat">I saved them, continue</a>
      </>
    );
  }
  if (step === "passkey") {
    return (
      <>
        <p>Add a passkey now, so you can sign in with your fingerprint, face or security key instead of the password.</p>
        <button className="btn btn-primary" type="button" disabled={busy} onClick={passkey}>Add a passkey</button>
        <a className="btn btn-secondary" href="/chat">Later</a>
        {error ? <p className="err" role="alert">{error}</p> : null}
      </>
    );
  }
  return (
    <form className="form" onSubmit={create} noValidate>
      <div className="field">
        <label className="field__label" htmlFor="name">Your name</label>
        <input id="name" className="field-input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
        <p className="field__hint">Aetheris calls you this in the app.</p>
      </div>
      <div className="field">
        <label className="field__label" htmlFor="password">Password</label>
        <input id="password" className="field-input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <p className="field__hint">At least 10 characters.</p>
      </div>
      {needsToken ? (
        <div className="field">
          <label className="field__label" htmlFor="token">Setup token</label>
          <input id="token" className="field-input mono" value={token} onChange={(e) => setToken(e.target.value)} />
          <p className="field__hint">SETUP_TOKEN from the server&apos;s .env.</p>
        </div>
      ) : null}
      <button className="btn btn-primary" disabled={busy || !name.trim() || !password}>Create the owner</button>
      {error ? <p className="err" role="alert">{error}</p> : null}
    </form>
  );
}
