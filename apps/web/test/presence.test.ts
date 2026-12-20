// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
// Presence across clients (docs/protocol.md, "Presence"): whoever is active holds everyone else's notifications.
import { beforeEach, describe, expect, it } from "vitest";
import { deviceHeld, PRESENCE_HOLD_MS, presenceFor, presenceJson, reportPresence, resetPresence, onPresenceChange } from "@/lib/presence";

const phone = { deviceId: 1, kind: "android" };
const desk = { deviceId: 12, kind: "desktop" };
const watch = { deviceId: 2, kind: "wear" };
const web = { session: "jti-browser" };

describe("presence across clients", () => {
  beforeEach(resetPresence);

  it("nothing reported: nobody is held (default-safe)", () => {
    expect(deviceHeld(1)).toBe(false);
    expect(presenceFor(desk).hold).toBe(false);
  });

  it("the active client holds every other client, never itself", () => {
    const t = 1_000_000;
    const v = reportPresence(desk, "edex", true, t);
    expect(v.hold).toBe(false);                          // its own toasts aren't held by itself
    expect(v.holdingUntil).toBe(t + PRESENCE_HOLD_MS);
    expect(deviceHeld(1, t + 1000)).toBe(true);           // the phone's pushes
    expect(deviceHeld(2, t + 1000)).toBe(true);           // the watch's
    expect(deviceHeld(12, t + 1000)).toBe(false);         // not the desktop's own
    expect(presenceFor(desk, t + 1000).hold).toBe(false);
  });

  it("the phone in the foreground holds the desktop's toasts; the web tab holds both", () => {
    const t = 2_000_000;
    reportPresence(phone, "android", true, t);
    expect(presenceFor(desk, t).hold).toBe(true);
    expect(presenceFor(desk, t).heldUntil).toBe(t + PRESENCE_HOLD_MS);
    expect(deviceHeld(1, t)).toBe(false);
    reportPresence(phone, "android", false, t + 10);
    reportPresence(web, "web", true, t + 20);
    expect(deviceHeld(1, t + 30)).toBe(true);
    expect(presenceFor(desk, t + 30).hold).toBe(true);
    expect(presenceFor(web, t + 30).hold).toBe(false);
    expect(presenceFor(desk, t + 30).active).toEqual([{ client: "web", kind: "browser", device_id: null, self: false, until: t + 20 + PRESENCE_HOLD_MS }]);
  });

  it("expires 3 minutes after the last heartbeat; active:false releases at once", () => {
    const t = 3_000_000;
    reportPresence(desk, "edex", true, t);
    reportPresence(desk, "edex", true, t + 60_000);       // a heartbeat extends
    expect(deviceHeld(1, t + 60_000 + PRESENCE_HOLD_MS - 1)).toBe(true);
    expect(deviceHeld(1, t + 60_000 + PRESENCE_HOLD_MS)).toBe(false);
    reportPresence(desk, "edex", true, t + 300_000);
    reportPresence(desk, "edex", false, t + 300_001);
    expect(deviceHeld(1, t + 300_002)).toBe(false);
  });

  it("two active clients: each is held by the other", () => {
    const t = 4_000_000;
    reportPresence(phone, "android", true, t);
    reportPresence(desk, "edex", true, t);
    expect(deviceHeld(1, t)).toBe(true);
    expect(presenceFor(desk, t).hold).toBe(true);
    expect(deviceHeld(2, t)).toBe(true);
    expect(presenceFor(watch, t).active.map((a) => a.client).sort()).toEqual(["android", "edex"]);
  });

  it("the wire form keeps pushes_held_until for older eDEX-DE and adds hold/held_until", () => {
    const t = 5_000_000;
    const j = presenceJson(reportPresence(desk, "edex", true, t));
    expect(j).toMatchObject({ hold: false, held_until: null, pushes_held_until: Math.round((t + PRESENCE_HOLD_MS) / 1000) });
  });

  it("notifies listeners when someone becomes active or stops, not on a plain extension", () => {
    let n = 0;
    const off = onPresenceChange(() => n++);
    reportPresence(phone, "android", true, 6_000_000);
    reportPresence(phone, "android", true, 6_060_000);
    reportPresence(phone, "android", false, 6_070_000);
    off();
    expect(n).toBe(2);
  });
});

import { inUse, presenceStep, PRESENCE_EVERY_MS, PRESENCE_IDLE_MS } from "@/components/chat/usePresence";
describe("the web tab's presence rule", () => {
  it("in use = visible, focused and touched in the last 2 minutes", () => {
    const now = 10_000_000;
    expect(inUse({ visible: true, focused: true, lastInput: now - 1000, now })).toBe(true);
    expect(inUse({ visible: false, focused: true, lastInput: now, now })).toBe(false);
    expect(inUse({ visible: true, focused: false, lastInput: now, now })).toBe(false);
    expect(inUse({ visible: true, focused: true, lastInput: now - PRESENCE_IDLE_MS, now })).toBe(false);
  });
  it("heartbeats every minute while in use, says inactive once", () => {
    expect(presenceStep(true, false, 0, 1)).toBe("active");
    expect(presenceStep(true, true, 1000, 1000 + PRESENCE_EVERY_MS - 1)).toBe(null);
    expect(presenceStep(true, true, 1000, 1000 + PRESENCE_EVERY_MS)).toBe("active");
    expect(presenceStep(false, true, 0, 5)).toBe("inactive");
    expect(presenceStep(false, false, 0, 5)).toBe(null);
  });
});
