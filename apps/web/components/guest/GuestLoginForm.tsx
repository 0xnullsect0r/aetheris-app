// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useEffect, useState } from "react";
import { postJson } from "@/components/api";
import { passkeysSupported } from "@/components/passkey-client";
import { guestPasskeySignIn } from "@/components/guest/guest-auth-client";

export function GuestLoginForm() {
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pk, setPk] = useState(false);
  useEffect(() => setPk(passkeysSupported()), []);

  async function withPasskey() {
    setBusy(true);
    setError("");
    const r = await guestPasskeySignIn();
    setBusy(false);
    if ("ok" in r) return location.assign("/g");
    setError(r.error);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const r = await postJson("/api/g/auth/login", { name, password });
    setBusy(false);
    if (r.ok) return location.assign("/g");
    setError(String(r.data.error ?? "That didn't work."));
  }

  return (
    <>
      {pk ? <button className="btn btn-primary" type="button" disabled={busy} onClick={withPasskey}>Sign in with a passkey</button> : null}
      {pk ? <p className="or">or</p> : null}
      <form className="form" onSubmit={submit} noValidate>
        <div className="field">
          <label className="field__label" htmlFor="gname">Your name</label>
          <input id="gname" className="field-input" autoComplete="username" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <label className="field__label" htmlFor="gpass">Password</label>
          <input id="gpass" className="field-input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <button className={pk ? "btn btn-secondary" : "btn btn-primary"} disabled={busy || !name.trim() || !password}>Sign in</button>
      </form>
      {error ? <p className="err" role="alert">{error}</p> : null}
      <p className="text-paper text-sm">Lost access? Ask for a new invite link.</p>
    </>
  );
}
