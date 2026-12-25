// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { describe, expect, it } from "vitest";
import { settleTurns, STALE_TURN_S } from "@/lib/stale-turns";
import { apply, emptyThread, type AeEvent } from "@/lib/timeline";

const ev = (id: number, ts: number, kind: string, { turn, ...data }: Record<string, unknown> = {}): AeEvent =>
  ({ id, ts, thread: "project:x", kind, turn, data } as AeEvent);

function thread(events: AeEvent[]) {
  const s = emptyThread();
  for (const e of events) apply(s, e);
  return s;
}

describe("settleTurns", () => {
  const open = thread([ev(1, 1000, "turn_start", { turn: "t1" }), ev(2, 1005, "tool_call", { turn: "t1", call_id: "c", kind: "bash", name: "Bash" })]);

  it("leaves a working agent's open turn alone, and returns the same state", () => {
    expect(settleTurns(open, "running", 5000)).toBe(open);
    expect(settleTurns(open, "background", 5000)).toBe(open);
  });
  it("leaves a recent open turn alone while the agent starts", () => {
    expect(settleTurns(open, "suspended", 1005 + STALE_TURN_S - 1)).toBe(open);
  });
  it("ends a quiet open turn of a stopped, suspended or new agent as interrupted, without touching the original", () => {
    for (const st of ["stopped", "suspended", "new", "exited", "idle", null]) {
      const out = settleTurns(open, st, 1005 + STALE_TURN_S + 1)!;
      expect(out).not.toBe(open);
      expect(out.turns.t1.end).toMatchObject({ status: "interrupted", seconds: 5, bashCalls: 1 });
      const item = out.items.find((i) => i.type === "turn");
      expect(item?.type === "turn" && item.turn.end?.status).toBe("interrupted");
      expect(open.turns.t1.end).toBeNull();
    }
  });
  it("ends an open turn when a later turn has ended, even while the agent works", () => {
    const s = thread([ev(1, 1000, "turn_start", { turn: "t1" }), ev(2, 2000, "turn_start", { turn: "t2" }), ev(3, 2010, "turn_end", { turn: "t2", status: "done" }), ev(4, 2020, "turn_start", { turn: "t3" })]);
    const out = settleTurns(s, "running", 2021)!;
    expect(out.turns.t1.end?.status).toBe("interrupted");
    expect(out.turns.t2.end?.status).toBe("done");
    expect(out.turns.t3.end).toBeNull();
  });
  it("passes undefined through", () => {
    expect(settleTurns(undefined, "stopped", 0)).toBeUndefined();
  });
  it("keeps the worker's open turn when Aetheris answers in the same thread", () => {
    const s = thread([
      ev(1, 1000, "turn_start", { turn: "w1", actor: "worker" }),
      ev(2, 1010, "turn_start", { turn: "a1", actor: "aetheris" }),
      ev(3, 1020, "turn_end", { turn: "a1", status: "done" }),
    ]);
    expect(settleTurns(s, "running", 1021)).toBe(s);
  });
  it("never ends Aetheris's own open turn because of the worker's state", () => {
    const s = thread([ev(1, 1000, "turn_start", { turn: "a1", actor: "aetheris" })]);
    expect(settleTurns(s, "stopped", 1000 + STALE_TURN_S + 10)).toBe(s);
  });
});
