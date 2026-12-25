// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useCallback, useEffect, useState } from "react";
import { getJson, postJson } from "@/components/api";
import { setDeviceScopes } from "@/components/passkey-client";

export interface DeviceRow {
  id: number;
  name: string;
  kind: "android" | "wear" | "desktop";
  scopes: string[];
  caps: string[];
  created_at: number;
  last_seen: number | null;
  expires_at: number | null;
  online?: boolean;
}

const KIND_LABEL: Record<DeviceRow["kind"], string> = { android: "Phone", wear: "Watch", desktop: "Desktop" };
const SENSITIVE: { scope: string; label: string; hint: string }[] = [
  { scope: "exec", label: "Run commands and open apps", hint: "Aetheris may ask to run a command or open an app or link; each request is approved on the desktop." },
  { scope: "context", label: "Screenshot and clipboard", hint: "Aetheris may ask for a screenshot or the clipboard; each request is approved on the desktop." },
  { scope: "ui", label: "Drive the interface", hint: "Aetheris may operate eDEX-DE itself (open panels and settings, switch presets, read its state). Programs, power and quit are refused by the desktop. The desktop must allow it too (\u201cAetheris may drive the eDEX interface\u201d)." },
  { scope: "admin", label: "Owner settings", hint: "eDEX-DE's Aetheris app may manage devices and pairing, guests, groups, agent tokens and read the audit log, like this Settings page. Signing-in changes stay here." },
];
/** A phone's grant: the voice assistant acting on it (docs/protocol.md, "Voice assistant"). */
const PHONE_GRANTS: { scope: string; label: string; hint: string }[] = [
  { scope: "phone", label: "Phone actions for the voice assistant", hint: "Aetheris may set timers and alarms, open apps, control media and navigation on this phone; calls and texts are read back and need your spoken yes and an unlocked phone." },
];
const date = (ts: number | null) => (ts ? new Date(ts * 1000).toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" }) : "never");

/**
 * Settings → Devices: pair a phone or a desktop, see which are online and what they can do, grant a
 * desktop exec/context (with a passkey), unpair. The list refreshes every 10 s (presence).
 */
export function Devices({ initial, url, auth, say }: { initial: DeviceRow[]; url: string; auth: { password: string; code: string }; say: (ok: boolean, text: string) => void }) {
  const [devices, setDevices] = useState(initial);
  const [pair, setPair] = useState<{ code: string; link: string; svg: string; kind: string } | null>(null);
  const [kind, setKind] = useState<"android" | "desktop">("android");
  const [ttl, setTtl] = useState<string>("");
  const [busy, setBusy] = useState<number | null>(null);

  const refresh = useCallback(async () => {
    const r = await getJson<{ devices: DeviceRow[] }>("/api/devices");
    if (r) setDevices(r.devices);
  }, []);
  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 10_000);
    return () => clearInterval(t);
  }, [refresh]);

  async function newPair() {
    const r = await postJson("/api/devices", { action: "pair", name: kind === "desktop" ? "Desktop" : "Phone", kind, ttlDays: ttl ? Number(ttl) : null });
    if (r.ok) setPair({ ...(r.data as unknown as { code: string; link: string; svg: string }), kind });
    else say(false, String(r.data.error ?? "Couldn't make a code."));
  }

  async function toggle(d: DeviceRow, scope: string, on: boolean) {
    setBusy(d.id);
    const next = on ? [...d.scopes, scope] : d.scopes.filter((s) => s !== scope);
    const r = await setDeviceScopes(d.id, next, on, auth);
    setBusy(null);
    if ("error" in r) say(false, r.error);
    else {
      say(true, on ? `${d.name} may now be asked to ${scope === "exec" ? "run commands" : scope === "ui" ? "drive its interface" : scope === "phone" ? "act on the phone" : "share its screen or clipboard"}.` : "Removed.");
      void refresh();
    }
  }

  return (
    <div>
      <p className="text-paper mb-3">
        Pair the Android app, or a desktop (eDEX-DE): enter this instance&apos;s address ({url}) there, then this code. Devices can read and send messages and get
        notifications; running commands or sharing the screen is granted separately below.
      </p>
      <div className="flex flex-wrap gap-2 items-center mb-4">
        <select className="field-input w-40" aria-label="Device kind" value={kind} onChange={(e) => setKind(e.target.value as "android" | "desktop")}>
          <option value="android">Phone</option>
          <option value="desktop">Desktop</option>
        </select>
        <select className="field-input w-48" aria-label="Token expiry" value={ttl} onChange={(e) => setTtl(e.target.value)}>
          <option value="">Token never expires</option>
          <option value="30">Expires in 30 days</option>
          <option value="90">Expires in 90 days</option>
          <option value="365">Expires in a year</option>
        </select>
        <button type="button" className="btn btn-primary" onClick={newPair}>{pair ? "New code" : `Pair a ${kind === "desktop" ? "desktop" : "phone"}`}</button>
      </div>
      {pair ? (
        <div className="flex flex-wrap gap-6 items-start mb-4">
          <div className="qr" dangerouslySetInnerHTML={{ __html: pair.svg }} aria-label="Pairing QR code" />
          <div className="flex flex-col gap-2">
            <p className="eyebrow">Pairing code · {pair.kind === "desktop" ? "desktop" : "phone"}</p>
            <p className="paircode">{pair.code.slice(0, 4)} {pair.code.slice(4)}</p>
            <p className="text-paper text-sm">Valid for 10 minutes, once.</p>
          </div>
        </div>
      ) : null}
      {devices.length === 0 ? <p className="text-label text-sm">No devices paired.</p> : null}
      {devices.map((d) => (
        <div className="device" key={d.id}>
          <div className="list-row">
            <div>
              <p className="mono">
                <span className="device__dot" data-online={d.online ? "" : undefined} aria-label={d.online ? "online" : "offline"} /> {d.name}{" "}
                <span className="text-label text-sm">· {KIND_LABEL[d.kind] ?? d.kind}{d.online ? " · online" : ""}</span>
              </p>
              <p className="text-label text-sm">
                Paired {date(d.created_at)} · last seen {date(d.last_seen)}
                {d.expires_at ? ` · token expires ${date(d.expires_at)}` : ""}
                {d.caps.length ? ` · can: ${d.caps.join(", ")}` : ""}
              </p>
              <p className="text-label text-sm">Scopes: {d.scopes.join(", ") || "none"}</p>
            </div>
            <button type="button" className="icon-btn" data-tone="danger" onClick={async () => {
              if (!confirm(`Unpair ${d.name}? It signs out at once.`)) return;
              const r = await postJson("/api/devices", { action: "revoke", id: d.id });
              if (r.ok) void refresh();
            }}>Unpair</button>
          </div>
          {d.kind === "desktop" || d.kind === "android" ? (
            <div className="device__grants">
              {(d.kind === "desktop" ? SENSITIVE : PHONE_GRANTS).map((s) => {
                const on = d.scopes.includes(s.scope);
                const id = `grant-${d.id}-${s.scope}`;
                return (
                  <div className="setting" key={s.scope}>
                    <div className="setting__text">
                      <span id={id}>{s.label}</span>
                      <span className="setting__hint">{s.hint}{on ? "" : " Turning this on asks for your passkey (or your password, without one)."}</span>
                    </div>
                    <button type="button" role="switch" className="toggle" aria-checked={on} aria-labelledby={id} disabled={busy === d.id} onClick={() => toggle(d, s.scope, !on)} />
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}
