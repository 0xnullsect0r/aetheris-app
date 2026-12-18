// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

/**
 * Owner presence at a desktop client (docs/protocol.md, "Presence"). While a client such as the eDEX-DE chat
 * panel reports the owner active, phone pushes are held: they'd only repeat what's on the screen in front of
 * them. Each active heartbeat holds pushes for PRESENCE_HOLD_MS; active:false ends the hold at once. Default-safe:
 * kept in memory only, so no heartbeat (or a restart) means pushes work as usual.
 */
export const PRESENCE_HOLD_MS = 3 * 60_000;

declare global {
  var __aethPresence: Map<string, number> | undefined;   // "device id:client" -> hold until (epoch ms)
}
const holds = () => (globalThis.__aethPresence ??= new Map());

/** Records a heartbeat. -> the time pushes are held until (epoch ms), or null when none is held. */
export function reportPresence(deviceId: number, client: string, active: boolean, now = Date.now()): number | null {
  const key = `${deviceId}:${client}`;
  if (active) holds().set(key, now + PRESENCE_HOLD_MS);
  else holds().delete(key);
  return pushesHeldUntil(now);
}

/** The latest hold still running (epoch ms), or null. */
export function pushesHeldUntil(now = Date.now()): number | null {
  let until = 0;
  for (const [k, t] of holds()) {
    if (t <= now) holds().delete(k);
    else until = Math.max(until, t);
  }
  return until || null;
}

export const pushesHeld = (now = Date.now()) => pushesHeldUntil(now) !== null;
