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
      <Notifications say={say} />
      <button type="button" className="btn btn-secondary" onClick={async () => { await postJson("/api/g/auth/logout", {}); location.assign("/g/login"); }}>Sign out</button>
      {msg ? <p className="ok-text" role="status">{msg}</p> : null}
      {err ? <p className="err" role="alert">{err}</p> : null}
      <a className="text-paper text-sm" href="/g">Back to your rooms</a>
    </div>
  );
}

const b64 = (s: string) => {
  const p = (s + "=".repeat((4 - (s.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(p), (c) => c.charCodeAt(0));
};

/**
 * Web Push from the installed app: on an iPhone (iOS 16.4+) only once it's on the Home Screen and opened from there.
 * Notifies when an agent, Aetheris or Ari writes in one of your rooms.
 */
function Notifications({ say }: { say: (ok: boolean, t: string) => void }) {
  const [state, setState] = useState<"unsupported" | "install" | "off" | "on" | "denied">("unsupported");
  useEffect(() => {
    void (async () => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        const ios = /iPad|iPhone|iPod/.test(navigator.userAgent);
        const standalone = (navigator as unknown as { standalone?: boolean }).standalone || matchMedia("(display-mode: standalone)").matches;
        return setState(ios && !standalone ? "install" : "unsupported");
      }
      if (Notification.permission === "denied") return setState("denied");
      const reg = await navigator.serviceWorker.getRegistration("/g/");
      setState((await reg?.pushManager.getSubscription()) ? "on" : "off");
    })();
  }, []);
  async function turnOn() {
    try {
      const reg = await navigator.serviceWorker.register("/g/sw.js", { scope: "/g/" });
      await navigator.serviceWorker.ready;
      if ((await Notification.requestPermission()) !== "granted") return setState("denied");
      const k = await (await fetch("/api/g/push", { cache: "no-store" })).json();
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(k.publicKey) });
      const r = await postJson("/api/g/push", { action: "subscribe", subscription: sub.toJSON() });
      if (!r.ok) return say(false, String(r.data.error ?? "Couldn't turn notifications on."));
      setState("on");
      say(true, "Notifications are on for this device.");
    } catch {
      say(false, "Couldn't turn notifications on here.");
    }
  }
  async function turnOff() {
    const reg = await navigator.serviceWorker.getRegistration("/g/");
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await postJson("/api/g/push", { action: "unsubscribe", endpoint: sub.endpoint });
      await sub.unsubscribe();
    }
    setState("off");
    say(true, "Notifications are off for this device.");
  }
  if (state === "unsupported") return null;
  if (state === "install") return <p className="text-paper text-sm">For notifications on an iPhone: tap Share, then Add to Home Screen, and open the rooms from there.</p>;
  if (state === "denied") return <p className="text-paper text-sm">Notifications are blocked for this site in your settings.</p>;
  return state === "on"
    ? <button type="button" className="btn btn-secondary" onClick={turnOff}>Turn notifications off on this device</button>
    : <button type="button" className="btn btn-secondary" onClick={turnOn}>Notify me when an agent or Ari replies</button>;
}
