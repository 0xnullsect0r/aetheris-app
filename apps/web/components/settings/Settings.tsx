// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useEffect, useState } from "react";
import { postJson, sendJson } from "@/components/api";
import { LogoutIcon } from "@/components/icons";
import { addPasskey, passkeysSupported } from "@/components/passkey-client";

interface Props {
  owner: { name: string };
  totp: boolean;
  passkeys: { id: string; name: string; created_at: number; last_used: number | null }[];
  recoveryLeft: number;
  devices: { id: number; name: string; created_at: number; last_seen: number | null }[];
  settings: { voiceReplies: boolean; dictation: boolean; showThinking: boolean; notifyQuestions: boolean; notifyMessages: boolean; notifyMilestones: boolean };
  instance: { url: string; version: string; backend: { version: string; tts: boolean; provider: string; discord: boolean } | null };
}

const date = (ts: number | null) => (ts ? new Date(ts * 1000).toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" }) : "never");

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section className="section mb-10">
      <div className="label-rule"><span className="label-rule__text">{label}</span><span className="label-rule__line" /></div>
      <div className="mt-2">{children}</div>
    </section>
  );
}

function Toggle({ label, hint, value, onChange, disabled }: { label: string; hint: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const id = label.replace(/\W+/g, "-").toLowerCase();
  return (
    <div className="setting">
      <div className="setting__text">
        <span id={id}>{label}</span>
        <span className="setting__hint">{hint}</span>
      </div>
      <button type="button" role="switch" className="toggle" aria-checked={value} aria-labelledby={id} disabled={disabled} onClick={() => onChange(!value)} />
    </div>
  );
}

/** Password (and a code with the authenticator on): asked before changes to how the owner signs in. */
function ReauthFields({ totp, value, onChange }: { totp: boolean; value: { password: string; code: string }; onChange: (v: { password: string; code: string }) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      <input className="field-input flex-1 min-w-48" type="password" autoComplete="current-password" placeholder="Your password" aria-label="Your password" value={value.password} onChange={(e) => onChange({ ...value, password: e.target.value })} />
      {totp ? <input className="field-input w-40 mono" inputMode="numeric" placeholder="Code" aria-label="Authenticator code" value={value.code} onChange={(e) => onChange({ ...value, code: e.target.value })} /> : null}
    </div>
  );
}

function Codes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  return (
    <div className="flex flex-col gap-3 my-3">
      <p>Recovery codes. Each signs you in once if you lose your passkey or phone. They are shown only now.</p>
      <div className="codes">{codes.map((c) => <span key={c}>{c}</span>)}</div>
      <button type="button" className="btn btn-secondary self-start" onClick={onDone}>I saved them</button>
    </div>
  );
}

export function Settings(p: Props) {
  const [settings, setSettings] = useState(p.settings);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [auth, setAuth] = useState({ password: "", code: "" });
  const [codes, setCodes] = useState<string[] | null>(null);
  const [pk, setPk] = useState(false);
  const [pair, setPair] = useState<{ code: string; link: string; svg: string; expiresAt: number } | null>(null);
  const [totpSetup, setTotpSetup] = useState<{ secret: string; svg: string } | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [newPw, setNewPw] = useState("");
  useEffect(() => setPk(passkeysSupported()), []);

  const say = (ok: boolean, text: string) => {
    setMsg(ok ? text : "");
    setErr(ok ? "" : text);
  };
  const reload = () => location.reload();

  async function save(patch: Partial<Props["settings"]>) {
    const next = { ...settings, ...patch };
    setSettings(next);
    const r = await sendJson("/api/settings", patch, "PUT");
    if (!r.ok) {
      setSettings(settings);
      say(false, "Couldn't save the setting.");
    }
  }

  async function newPair() {
    const r = await postJson("/api/devices", { action: "pair", name: "Phone" });
    if (r.ok) setPair(r.data as unknown as typeof pair);
    else say(false, String(r.data.error ?? "Couldn't make a code."));
  }

  return (
    <div>
      {msg ? <p className="ok-text mb-4" role="status">{msg}</p> : null}
      {err ? <p className="err mb-4" role="alert">{err}</p> : null}

      <Section label="The app">
        <Toggle label="Voice replies" hint={p.instance.backend?.tts ? `New replies in the open thread are read aloud (${p.instance.backend.provider || "the backend's voice"}).` : "Needs voice turned on in the Aetheris backend (ElevenLabs or local)."} value={settings.voiceReplies} onChange={(v) => save({ voiceReplies: v })} disabled={!p.instance.backend?.tts && !settings.voiceReplies} />
        <Toggle label="Dictation" hint="A microphone button in the message box: speak instead of typing (your browser's or phone's speech recognition)." value={settings.dictation} onChange={(v) => save({ dictation: v })} />
        <Toggle label="Show thinking while it runs" hint="Open the live thinking under the spinner by default. You can always open it with a tap." value={settings.showThinking} onChange={(v) => save({ showThinking: v })} />
        <Toggle label="Notify me about questions" hint="Phones get a notification (high importance) when an agent asks you something." value={settings.notifyQuestions} onChange={(v) => save({ notifyQuestions: v })} />
        <Toggle label="Notify me about messages" hint="Every message Aetheris writes to you, unless that chat is open on the phone." value={settings.notifyMessages} onChange={(v) => save({ notifyMessages: v })} />
        <Toggle label="Notify me about milestones" hint="Agents' own progress notes: releases, builds done, blockers." value={settings.notifyMilestones} onChange={(v) => save({ notifyMilestones: v })} />
      </Section>

      <Section label="Phones">
        <p className="text-paper mb-3">Install Aetheris on Android, enter this instance&apos;s address ({p.instance.url}), then scan the code or type it in.</p>
        {pair ? (
          <div className="flex flex-wrap gap-6 items-start mb-4">
            <div className="qr" dangerouslySetInnerHTML={{ __html: pair.svg }} aria-label="Pairing QR code" />
            <div className="flex flex-col gap-2">
              <p className="eyebrow">Pairing code</p>
              <p className="paircode">{pair.code.slice(0, 4)} {pair.code.slice(4)}</p>
              <p className="text-paper text-sm">Valid for 10 minutes, once.</p>
              <button type="button" className="btn btn-secondary self-start" onClick={newPair}>New code</button>
            </div>
          </div>
        ) : (
          <button type="button" className="btn btn-primary mb-4" onClick={newPair}>Pair a phone</button>
        )}
        {p.devices.length === 0 ? <p className="text-label text-sm">No phones paired.</p> : null}
        {p.devices.map((d) => (
          <div className="list-row" key={d.id}>
            <div>
              <p className="mono">{d.name}</p>
              <p className="text-label text-sm">Paired {date(d.created_at)} · last seen {date(d.last_seen)}</p>
            </div>
            <button type="button" className="icon-btn" data-tone="danger" onClick={async () => {
              if (!confirm(`Unpair ${d.name}? It signs out at once.`)) return;
              const r = await postJson("/api/devices", { action: "revoke", id: d.id });
              if (r.ok) reload();
            }}>Unpair</button>
          </div>
        ))}
      </Section>

      <Section label="Signing in">
        {codes ? <Codes codes={codes} onDone={reload} /> : null}
        <p className="text-paper mb-3">Changes here need your password{p.totp ? " and a code from your authenticator app" : ""}.</p>
        <ReauthFields totp={p.totp} value={auth} onChange={setAuth} />

        <h3 className="h3 mt-6 mb-2">Passkeys</h3>
        {p.passkeys.map((k) => (
          <div className="list-row" key={k.id}>
            <div>
              <p className="mono">{k.name}</p>
              <p className="text-label text-sm">Added {date(k.created_at)} · last used {date(k.last_used)}</p>
            </div>
            <button type="button" className="icon-btn" data-tone="danger" onClick={async () => {
              const r = await postJson("/api/account/passkeys", { step: "remove", id: k.id, ...auth });
              if (r.ok) reload();
              else say(false, String(r.data.error ?? "Couldn't remove it."));
            }}>Remove</button>
          </div>
        ))}
        {pk ? (
          <button type="button" className="btn btn-secondary mt-3" onClick={async () => {
            const r = await addPasskey(navigator.platform ? `Passkey (${navigator.platform})` : "Passkey", auth);
            if ("error" in r) return say(false, r.error);
            if (r.recoveryCodes?.length) setCodes(r.recoveryCodes);
            else reload();
          }}>Add a passkey</button>
        ) : <p className="text-label text-sm">This browser can&apos;t make passkeys.</p>}

        <h3 className="h3 mt-6 mb-2">Authenticator app</h3>
        {p.totp ? (
          <div className="flex flex-wrap gap-2 items-center">
            <span className="state" data-state="idle">on</span>
            <button type="button" className="icon-btn" onClick={async () => {
              const r = await postJson("/api/account/totp", { step: "recovery", ...auth });
              if (r.ok) setCodes(r.data.recoveryCodes as string[]);
              else say(false, String(r.data.error));
            }}>New recovery codes</button>
            <button type="button" className="icon-btn" data-tone="danger" onClick={async () => {
              const r = await postJson("/api/account/totp", { step: "disable", ...auth });
              if (r.ok) reload();
              else say(false, String(r.data.error));
            }}>Turn off</button>
            <span className="text-label text-sm">{p.recoveryLeft} recovery codes left</span>
          </div>
        ) : totpSetup ? (
          <div className="flex flex-wrap gap-6 items-start">
            <div className="qr" dangerouslySetInnerHTML={{ __html: totpSetup.svg }} aria-label="Authenticator QR code" />
            <div className="flex flex-col gap-2">
              <p className="text-paper text-sm">Scan it, or enter <span className="mono">{totpSetup.secret}</span>, then type the 6-digit code.</p>
              <input className="field-input mono w-40" inputMode="numeric" aria-label="Code" value={totpCode} onChange={(e) => setTotpCode(e.target.value)} />
              <button type="button" className="btn btn-primary self-start" onClick={async () => {
                const r = await postJson("/api/account/totp", { step: "confirm", code: totpCode });
                if (r.ok) setCodes(r.data.recoveryCodes as string[]);
                else say(false, String(r.data.error));
              }}>Turn on</button>
            </div>
          </div>
        ) : (
          <button type="button" className="btn btn-secondary" onClick={async () => {
            const r = await postJson("/api/account/totp", { step: "begin", ...auth });
            if (r.ok) setTotpSetup(r.data as unknown as { secret: string; svg: string });
            else say(false, String(r.data.error));
          }}>Set up an authenticator app</button>
        )}

        <h3 className="h3 mt-6 mb-2">Password</h3>
        <div className="flex flex-wrap gap-2">
          <input className="field-input flex-1 min-w-48" type="password" autoComplete="new-password" placeholder="New password (10+ characters)" aria-label="New password" value={newPw} onChange={(e) => setNewPw(e.target.value)} />
          <button type="button" className="btn btn-secondary" disabled={!newPw} onClick={async () => {
            const r = await postJson("/api/account", { action: "password", ...auth, newPassword: newPw });
            if (r.ok) {
              setNewPw("");
              say(true, "Password changed. Other browsers are signed out.");
            } else say(false, String(r.data.error));
          }}>Change</button>
        </div>
      </Section>

      <Section label="This instance">
        <table className="spec">
          <tbody>
            <tr><th scope="row">Address</th><td className="mono">{p.instance.url}</td></tr>
            <tr><th scope="row">Owner</th><td>{p.owner.name}</td></tr>
            <tr><th scope="row">Web</th><td className="mono">{p.instance.version}</td></tr>
            <tr><th scope="row">Backend</th><td className="mono">{p.instance.backend ? p.instance.backend.version : "not reachable"}</td></tr>
            <tr><th scope="row">Discord</th><td>{p.instance.backend ? (p.instance.backend.discord ? "on (optional)" : "off") : "?"}</td></tr>
          </tbody>
        </table>
        <p className="text-paper text-sm mt-4">
          Aetheris is free software under the GNU Affero General Public License v3 (AGPL-3.0-or-later). Source:{" "}
          <a className="link" href="https://github.com/0xnullsect0r/aetheris-app" target="_blank" rel="noreferrer">aetheris-app</a> and{" "}
          <a className="link" href="https://github.com/0xnullsect0r/aetheris" target="_blank" rel="noreferrer">aetheris</a>.
        </p>
        <div className="flex flex-wrap gap-2 mt-4">
          <button type="button" className="icon-btn" onClick={async () => {
            await postJson("/api/account", { action: "signout-everywhere" });
            say(true, "Every other browser is signed out.");
          }}>Sign out other browsers</button>
          <button type="button" className="icon-btn" onClick={async () => {
            await postJson("/api/auth/logout");
            location.assign("/login");
          }}><LogoutIcon /> Sign out</button>
        </div>
      </Section>
    </div>
  );
}
