// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { describe, expect, it } from "vitest";
import { PRESENCE_HOLD_MS, pushesHeld, pushesHeldUntil, reportPresence } from "@/lib/presence";

describe("presence holds phone pushes", () => {
  it("default-safe: no heartbeat, no hold", () => {
    globalThis.__aethPresence = undefined;
    expect(pushesHeld(1_000)).toBe(false);
  });
  it("an active heartbeat holds pushes for 3 minutes; later heartbeats extend it; it lapses on its own", () => {
    globalThis.__aethPresence = undefined;
    const t = 1_000_000;
    expect(reportPresence(7, "edex", true, t)).toBe(t + PRESENCE_HOLD_MS);
    expect(pushesHeld(t + 60_000)).toBe(true);
    reportPresence(7, "edex", true, t + 60_000);
    expect(pushesHeld(t + PRESENCE_HOLD_MS + 30_000)).toBe(true);
    expect(pushesHeld(t + 60_000 + PRESENCE_HOLD_MS)).toBe(false);
    expect(pushesHeldUntil(t + 60_000 + PRESENCE_HOLD_MS)).toBeNull();
  });
  it("active:false resumes pushes at once (only for that client)", () => {
    globalThis.__aethPresence = undefined;
    reportPresence(7, "edex", true, 0);
    reportPresence(8, "edex", true, 0);
    expect(reportPresence(7, "edex", false, 1000)).toBe(PRESENCE_HOLD_MS);   // device 8 still holds
    expect(reportPresence(8, "edex", false, 1000)).toBeNull();
    expect(pushesHeld(1000)).toBe(false);
  });
});
