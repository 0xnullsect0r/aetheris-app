// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useEffect, useState } from "react";
import { postJson } from "@/components/api";
import { passkeysSupported } from "@/components/passkey-client";
import { guestAddPasskey } from "@/components/guest/guest-auth-client";

export function GuestAccount({ name, passkeys, hasPassword }: { name: string; passkeys: number; hasPassword: boolean }) {
  const [pk, setPk] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [password, setPassword] = useState("");
  useEffect(() => setPk(passkeysSupported()), []);
  const say = (ok: boolean, t: string) => (setMsg(ok ? t : ""), setErr(ok ? "" : t));
  return (
    <div className="flex flex-col gap-4">
      <p className="text-paper">Signed in as {name}. {passkeys} passkey{passkeys === 1 ? "" : "s"}{hasPassword ? ", and a password" : ""}.</p>
      {pk ? <button type="button" className="btn btn-secondary" onClick={async () => { const r = await guestAddPasskey(); say("ok" in r, "ok" in r ? "Passkey added." : r.error); }}>Add a passkey on this device</button> : null}
      <form className="form" onSubmit={async (e) => { e.preventDefault(); const r = await postJson("/api/g/auth/password", { password }); say(r.ok, r.ok ? "Password saved." : String(r.data.error ?? "That didn't work.")); if (r.ok) setPassword(""); }}>
        <label className="field">
          <span className="field__label">{hasPassword ? "Change your password" : "Set a password (fallback)"}</span>
          <input className="field-input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <button className="btn btn-secondary" disabled={password.length < 10}>Save password</button>
      </form>
      <button type="button" className="btn btn-secondary" onClick={async () => { await postJson("/api/g/auth/logout", {}); location.assign("/g/login"); }}>Sign out</button>
      {msg ? <p className="ok-text" role="status">{msg}</p> : null}
      {err ? <p className="err" role="alert">{err}</p> : null}
      <a className="text-paper text-sm" href="/g">Back to your rooms</a>
    </div>
  );
}
