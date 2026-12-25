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
      <ClaudeTokens say={say} />
      <Notifications say={say} />
      <button type="button" className="btn btn-secondary" onClick={async () => { await postJson("/api/g/auth/logout", {}); location.assign("/g/login"); }}>Sign out</button>
      {msg ? <p className="ok-text" role="status">{msg}</p> : null}
      {err ? <p className="err" role="alert">{err}</p> : null}
      <a className="text-paper text-sm" href="/g">Back to your agents</a>
    </div>
  );
}

const b64 = (s: string) => {
  const p = (s + "=".repeat((4 - (s.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(p), (c) => c.charCodeAt(0));
};

/**
 * Web Push from the installed app: on an iPhone (iOS 16.4+) only once it's on the Home Screen and opened from there.
 * Notifies when an agent answers you or someone pings you in an agent's thread.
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
  if (state === "install") return <p className="text-paper text-sm">For notifications on an iPhone: tap Share, then Add to Home Screen, and open the app from there.</p>;
  if (state === "denied") return <p className="text-paper text-sm">Notifications are blocked for this site in your settings.</p>;
  return state === "on"
    ? <button type="button" className="btn btn-secondary" onClick={turnOff}>Turn notifications off on this device</button>
    : <button type="button" className="btn btn-secondary" onClick={turnOn}>Notify me when an agent or Ari replies</button>;
}

interface Tok { id: number; name: string; status: string; created_at: number; last_used: number | null }
const when = (ts: number | null) => (ts ? new Date(ts * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "never");

/**
 * Your own Claude's token for the MCP server (docs/guest-agent.md): make, rotate and revoke it yourself. A new token
 * is shown once, inside the command that connects Claude Code. Treat it like a password.
 */
function ClaudeTokens({ say }: { say: (ok: boolean, t: string) => void }) {
  const [tokens, setTokens] = useState<Tok[] | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void fetch("/api/g/tokens", { cache: "no-store" }).then(async (r) => r.ok && setTokens(((await r.json()) as { tokens: Tok[] }).tokens));
  }, []);
  async function act(body: Record<string, unknown>, done: string) {
    if (body.action === "rotate" && !confirm("Rotate this token? The old one stops working at once; paste the new command into Claude.")) return;
    if (body.action === "revoke" && !confirm("Revoke this token? Your Claude loses access until you make a new one.")) return;
    setBusy(true);
    const r = await postJson("/api/g/tokens", body);
    setBusy(false);
    if (!r.ok) return say(false, String(r.data.error ?? "That didn't work."));
    setTokens(r.data.tokens as Tok[]);
    setFresh((r.data.command as string | undefined) ?? null);
    say(true, done);
  }
  const active = (tokens ?? []).filter((t) => t.status === "active");
  return (
    <section className="flex flex-col gap-3" aria-label="Claude token">
      <p className="field__label">Claude (MCP) token</p>
      <p className="text-paper text-sm">Lets your own Claude Code read and write in your agent chats. It can do only what you can, and nothing it writes counts as Ari&apos;s approval.</p>
      {fresh ? (
        <div className="card flex flex-col gap-2" role="status">
          <p className="font-bold">Run this in Terminal on your Mac. It&apos;s shown only now.</p>
          <code className="mono break-all select-all" data-testid="mcp-command">{fresh}</code>
          <div className="flex gap-2">
            <button type="button" className="btn btn-secondary" onClick={() => navigator.clipboard?.writeText(fresh)}>Copy</button>
            <button type="button" className="btn btn-secondary" onClick={() => setFresh(null)}>Done</button>
          </div>
          <p className="text-paper text-sm">Then start claude and type /mcp: &quot;aetheris&quot; should show as connected.</p>
        </div>
      ) : null}
      {active.map((t) => (
        <div key={t.id} className="flex flex-wrap gap-2 items-center text-sm" data-token={t.id}>
          <span className="font-bold">{t.name}</span>
          <span className="text-paper">made {when(t.created_at)} · last used {when(t.last_used)}</span>
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => act({ action: "rotate", id: t.id }, "New token made; the old one no longer works.")}>Rotate</button>
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => act({ action: "revoke", id: t.id }, "Token revoked.")}>Revoke</button>
        </div>
      ))}
      {tokens && !active.length ? <p className="text-paper text-sm">No token yet.</p> : null}
      {tokens && active.length < 3 ? <button type="button" className="btn btn-secondary self-start" disabled={busy} onClick={() => act({ action: "create" }, "Token made.")}>Make a token for my Claude</button> : null}
    </section>
  );
}
