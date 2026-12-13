// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useEffect, useRef, useState } from "react";
import { postJson } from "@/components/api";
import { passkeySignIn, passkeysSupported } from "@/components/passkey-client";

type Second = { totp: boolean; passkey: boolean } | null;

export function LoginForm({ next }: { next: string }) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [second, setSecond] = useState<Second>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pk, setPk] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => setPk(passkeysSupported()), []);
  useEffect(() => {
    if (second?.totp) codeRef.current?.focus();
  }, [second]);

  const done = () => location.assign(next);

  async function withPasskey(purpose: "login" | "second") {
    setBusy(true);
    setError("");
    const r = await passkeySignIn(purpose);
    setBusy(false);
    if ("ok" in r) return done();
    setError(r.error);
    if (r.restart) setSecond(null);
  }

  async function submitPassword(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const r = await postJson("/api/auth/login", { password });
    setBusy(false);
    if (r.ok && r.data.ok) return done();
    if (r.ok && r.data.second) return setSecond(r.data.second as Second);
    if (r.data.setup) return location.assign("/setup");
    setError(String(r.data.error ?? "That didn't work."));
  }

  async function submitCode(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const r = await postJson("/api/auth/login/second", { code });
    setBusy(false);
    if (r.ok) return done();
    setError(String(r.data.error ?? "That code didn't work."));
    if (r.data.restart) setSecond(null);
  }

  if (second) {
    return (
      <>
        <p className="text-paper">One more step.</p>
        {second.passkey && pk ? (
          <button className="btn btn-primary" type="button" disabled={busy} onClick={() => withPasskey("second")}>
            Use a passkey
          </button>
        ) : null}
        {second.passkey && second.totp ? <p className="or">or</p> : null}
        <form className="form" onSubmit={submitCode} noValidate>
          <div className="field">
            <label className="field__label" htmlFor="code">{second.totp ? "Code from your authenticator app, or a recovery code" : "A recovery code"}</label>
            <input ref={codeRef} id="code" className="field-input mono" inputMode={second.totp ? "numeric" : "text"} autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} aria-describedby={error ? "login-err" : undefined} />
          </div>
          <button className={second.passkey ? "btn btn-secondary" : "btn btn-primary"} disabled={busy || !code.trim()}>Continue</button>
        </form>
        {error ? <p id="login-err" className="err" role="alert">{error}</p> : null}
      </>
    );
  }

  return (
    <>
      {pk ? (
        <>
          <button className="btn btn-primary" type="button" disabled={busy} onClick={() => withPasskey("login")}>
            Sign in with a passkey
          </button>
          <p className="or">or</p>
        </>
      ) : null}
      <form className="form" onSubmit={submitPassword} noValidate>
        <input type="text" name="username" autoComplete="username" value="owner" readOnly hidden />
        <div className="field">
          <label className="field__label" htmlFor="password">Password</label>
          <input id="password" className="field-input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} aria-describedby={error ? "login-err" : undefined} />
        </div>
        <button className={pk ? "btn btn-secondary" : "btn btn-primary"} disabled={busy || !password}>Sign in</button>
      </form>
      {error ? <p id="login-err" className="err" role="alert">{error}</p> : null}
    </>
  );
}
