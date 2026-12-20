// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

/**
 * Where the owner is right now (docs/protocol.md, "Presence"). Every client the owner is actively using (the
 * phone app in the foreground, a visible web tab in use, the eDEX-DE chat, a watch) heartbeats about once a
 * minute. While one client is active, notifications on every OTHER client are held: they would only repeat
 * what is on the screen in front of the owner. A heartbeat holds for PRESENCE_HOLD_MS; active:false releases
 * at once. A client's own presence never holds its own notifications.
 *
 * Default-safe: in memory only, so no heartbeat (or a restart) means every client notifies as before.
 */
export const PRESENCE_HOLD_MS = 3 * 60_000;

/** Who sent a heartbeat: a paired device (by id), or the owner's browser (by session). */
export type PresenceCaller = { deviceId: number; kind: string } | { session: string };

interface Entry {
  key: string;
  deviceId: number | null;
  session: string | null;
  client: string;
  kind: string;
  until: number;
}

/** What a client should know: whether its own notifications are held, until when, and who is active. */
export interface PresenceView {
  /** Notifications on this client should be held (another client is active). */
  hold: boolean;
  /** Until when (epoch ms), or null. */
  heldUntil: number | null;
  /** Until when this caller's own heartbeats hold the others (epoch ms), or null. */
  holdingUntil: number | null;
  active: { client: string; kind: string; device_id: number | null; self: boolean; until: number }[];
}

declare global {
  var __aethPresence2: { entries: Map<string, Entry>; listeners: Set<() => void> } | undefined;
}
const state = () => (globalThis.__aethPresence2 ??= { entries: new Map(), listeners: new Set() });

const keyOf = (c: PresenceCaller, client: string) => ("deviceId" in c ? `d${c.deviceId}` : `s${c.session}`) + `:${client}`;
const isSelf = (e: Entry, c: PresenceCaller) => ("deviceId" in c ? e.deviceId === c.deviceId : e.session === c.session);

function live(now: number): Entry[] {
  const out: Entry[] = [];
  let changed = false;
  for (const [k, e] of state().entries) {
    if (e.until <= now) {
      state().entries.delete(k);
      changed = true;
    } else out.push(e);
  }
  if (changed) queueMicrotask(notify);
  return out;
}

function notify() {
  for (const f of state().listeners) {
    try {
      f();
    } catch {
      /* a listener's own problem */
    }
  }
}

/** Records a heartbeat. -> what this caller should know now. */
export function reportPresence(caller: PresenceCaller, client: string, active: boolean, now = Date.now()): PresenceView {
  const key = keyOf(caller, client);
  const had = state().entries.has(key);
  if (active) {
    state().entries.set(key, {
      key,
      deviceId: "deviceId" in caller ? caller.deviceId : null,
      session: "session" in caller ? caller.session : null,
      client,
      kind: "deviceId" in caller ? caller.kind : "browser",
      until: now + PRESENCE_HOLD_MS,
    });
  } else state().entries.delete(key);
  if (active !== had) notify();
  return presenceFor(caller, now);
}

/** What a caller should know, without changing anything. */
export function presenceFor(caller: PresenceCaller, now = Date.now()): PresenceView {
  const all = live(now);
  const others = all.filter((e) => !isSelf(e, caller));
  const mine = all.filter((e) => isSelf(e, caller));
  const heldUntil = others.length ? Math.max(...others.map((e) => e.until)) : null;
  const holdingUntil = mine.length ? Math.max(...mine.map((e) => e.until)) : null;
  return {
    hold: heldUntil !== null,
    heldUntil,
    holdingUntil,
    active: all.map((e) => ({ client: e.client, kind: e.kind, device_id: e.deviceId, self: isSelf(e, caller), until: e.until })),
  };
}

/** Push to this device now? No while another client is active (server-side pushes: lib/push.ts). */
export const deviceHeld = (deviceId: number, now = Date.now()) => presenceFor({ deviceId, kind: "" }, now).hold;

/** Calls `f` whenever someone becomes active or stops (heartbeats that only extend don't count). */
export function onPresenceChange(f: () => void): () => void {
  state().listeners.add(f);
  // Expired heartbeats count as changes too: sweep while anyone listens.
  const g = globalThis as { __aethPresenceSweep?: ReturnType<typeof setInterval> };
  if (!g.__aethPresenceSweep) {
    g.__aethPresenceSweep = setInterval(() => {
      live(Date.now());
      if (!state().listeners.size && g.__aethPresenceSweep) {
        clearInterval(g.__aethPresenceSweep);
        g.__aethPresenceSweep = undefined;
      }
    }, SWEEP_MS);
    (g.__aethPresenceSweep as { unref?: () => void }).unref?.();
  }
  return () => {
    state().listeners.delete(f);
  };
}

const SWEEP_MS = 10_000;

/** The wire form (docs/protocol.md, "Presence"): seconds, not ms. */
export function presenceJson(v: PresenceView) {
  const s = (t: number | null) => (t ? Math.round(t / 1000) : null);
  return {
    hold: v.hold,
    held_until: s(v.heldUntil),
    // Until when this caller holds the others' notifications (what eDEX-DE 4.7+ reads).
    pushes_held_until: s(v.holdingUntil),
    active: v.active.map((a) => ({ ...a, until: Math.round(a.until / 1000) })),
  };
}

/** Tests only. */
export function resetPresence() {
  state().entries.clear();
}
