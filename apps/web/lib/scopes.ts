// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

/**
 * Device kinds and scopes (docs/protocol.md, "Devices"). A device token carries scopes; the owner in a
 * browser has all of them. `exec`, `context`, `ui`, `phone` and `admin` are never defaults: the owner grants them per device in
 * Settings → Devices, after a passkey.
 */
export const KINDS = ["android", "wear", "desktop"] as const;
export type DeviceKind = (typeof KINDS)[number];

export const SCOPES = ["chat", "status", "notify", "exec", "context", "ui", "phone", "admin"] as const;
export type Scope = (typeof SCOPES)[number];

/** What each scope allows. */
export const SCOPE_TEXT: Record<Scope, string> = {
  status: "Read threads, events, worker state and usage",
  chat: "Send messages, answer questions, control workers",
  notify: "Notifications (push, the device channel's notices)",
  exec: "Aetheris may ask this device to run commands and open apps or links (each one approved on the device)",
  context: "Aetheris may ask this device for a screenshot or the clipboard (each one approved on the device)",
  ui: "Aetheris may drive the desktop's interface (eDEX-DE: panels, presets, its state); no programs, power or quit",
  phone: "The voice assistant may act on this phone: timers, alarms, apps, media, navigation, and calls and texts after a spoken yes",
  admin: "Owner settings from this device: devices and pairing, guests, groups, agent tokens and the audit log (eDEX-DE's Aetheris app). Signing-in changes (passkeys, password, authenticator) stay on the website.",
};

export const DEFAULT_SCOPES: readonly Scope[] = ["chat", "status", "notify"];
/** Scopes that need a passkey (or the password, without one) to grant. */
export const SENSITIVE: readonly Scope[] = ["exec", "context", "ui", "phone", "admin"];

/** What a device reports it can do on its channel (docs/protocol.md, "Device channel"). */
export const CAPS = ["exec", "screenshot", "clipboard", "notify", "open_url", "ui", "phone", "voice"] as const;
export type Cap = (typeof CAPS)[number];

/** The scope a channel action needs on top of the device reporting the cap. */
export const ACTION_SCOPE: Record<Cap, Scope> = { exec: "exec", open_url: "exec", screenshot: "context", clipboard: "context", notify: "notify", ui: "ui", phone: "phone", voice: "chat" };

export const isKind = (k: unknown): k is DeviceKind => typeof k === "string" && (KINDS as readonly string[]).includes(k);

/** Stored form ("chat status notify") → a clean, ordered list of known scopes. */
export function parseScopes(s: string | null | undefined): Scope[] {
  const set = new Set((s ?? "").split(/[\s,]+/));
  return SCOPES.filter((x) => set.has(x));
}
export const formatScopes = (s: readonly string[]) => parseScopes(s.join(" ")).join(" ");

/** Reported caps → a clean, ordered list of known ones. */
export function parseCaps(s: string | null | undefined): Cap[] {
  const set = new Set((s ?? "").split(/[\s,]+/));
  return CAPS.filter((x) => set.has(x));
}
