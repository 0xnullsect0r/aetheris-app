// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { describe, expect, it } from "vitest";
import { askText, computeReceipts, entriesOf, stallText, type ReceiptEntry } from "@/lib/receipts";
import { addPending, apply, emptyThread, markFailed, type AeEvent } from "@/lib/timeline";

const T0 = 1_765_600_000;
const main = (now: number) => ({ project: false, workerBusy: false, now });
const proj = (now: number, workerBusy = false) => ({ project: true, workerBusy, now });

let id = 1;
const ev = (thread: string, kind: string, ts: number, data: Record<string, unknown> = {}, turn?: string): AeEvent => ({ id: id++, ts, thread, kind, data, ...(turn ? { turn } : {}) });

/** The one shown receipt for `key` (or undefined). */
const of = (entries: ReceiptEntry[], key: string, o: Parameters<typeof computeReceipts>[1]) => computeReceipts(entries, o).receipts.find((r) => r.key === key);

describe("receipts", () => {
  const sent: ReceiptEntry = { type: "out", key: "m1", ts: T0 };

  it("goes Sending → Sent → Seen → nothing", () => {
    expect(of([{ ...sent, pending: true }], "m1", main(T0))?.text).toBe("Sending…");
    expect(of([sent], "m1", main(T0 + 5))?.state).toBe("sent");
    const seen: ReceiptEntry[] = [sent, { type: "turn", id: "t1", ts: T0 + 1, lastTs: T0 + 3, ended: false }];
    expect(of(seen, "m1", main(T0 + 10))?.text).toBe("Seen");
    expect(of([...seen, { type: "reply", ts: T0 + 4, turn: "t1" }], "m1", main(T0 + 10))).toBeUndefined();
  });

  it("shows a failed send with Retry, also on an older message", () => {
    const r = computeReceipts([{ type: "out", key: "a", ts: T0, failed: true }, { type: "out", key: "b", ts: T0 + 1 }, { type: "reply", ts: T0 + 2 }], main(T0 + 3));
    expect(r.receipts).toEqual([{ key: "a", state: "failed", text: "Not sent", retry: true, resend: false, ask: false }]);
  });

  it("only the newest outgoing message has a receipt", () => {
    const r = computeReceipts([{ type: "out", key: "a", ts: T0 }, { type: "out", key: "b", ts: T0 + 100 }], main(T0 + 101));
    expect(r.receipts.map((x) => x.key)).toEqual(["b"]);
  });

  it("nudges after 45 s in main and 90 s in a project, from timestamps alone", () => {
    const r = computeReceipts([sent], main(T0 + 44));
    expect(r.receipts[0].state).toBe("sent");
    expect(r.nextAt).toBe(T0 + 45);
    const late = of([sent], "m1", main(T0 + 45));
    expect(late).toMatchObject({ state: "no_reply", text: "No reply yet", resend: true, ask: false });
    expect(of([sent], "m1", proj(T0 + 60))?.state).toBe("sent");
    expect(of([sent], "m1", proj(T0 + 90))).toMatchObject({ state: "no_reply", resend: true, ask: true });
  });

  it("no nudge while a project's worker is running or in the background", () => {
    expect(of([sent], "m1", proj(T0 + 600, true))?.state).toBe("sent");
  });

  it("a background turn (system input) is not Seen", () => {
    const e: ReceiptEntry[] = [sent, { type: "input", ts: T0 + 1 }, { type: "turn", id: "bg", ts: T0 + 2, lastTs: T0 + 3, ended: true }, { type: "reply", ts: T0 + 3, turn: "bg" }];
    expect(of(e, "m1", main(T0 + 10))?.state).toBe("sent");
    expect(of(e, "m1", main(T0 + 50))?.state).toBe("no_reply");
    // The next turn is the owner's.
    e.push({ type: "turn", id: "t2", ts: T0 + 51, lastTs: T0 + 51, ended: false });
    expect(of(e, "m1", main(T0 + 52))?.state).toBe("seen");
  });

  it("a turn that began before the message and its messages don't count", () => {
    const e: ReceiptEntry[] = [{ type: "turn", id: "old", ts: T0 - 10, lastTs: T0 + 5, ended: false }, sent, { type: "reply", ts: T0 + 5, turn: "old" }];
    expect(of(e, "m1", main(T0 + 10))?.state).toBe("sent");
  });

  it("a stalled turn reads No reply yet after 120 s of silence, and clears on new activity", () => {
    const turn = { type: "turn" as const, id: "t1", ts: T0 + 1, lastTs: T0 + 4, ended: false };
    const r = computeReceipts([sent, turn], main(T0 + 100));
    expect(r.receipts[0].state).toBe("seen");
    expect(r.nextAt).toBe(T0 + 124);
    expect(of([sent, turn], "m1", main(T0 + 124))).toMatchObject({ state: "stalled", text: "No reply yet", resend: true, ask: false });
    expect(of([sent, turn], "m1", proj(T0 + 124, true))).toMatchObject({ state: "stalled", ask: true });
    expect(of([sent, { ...turn, lastTs: T0 + 123 }], "m1", main(T0 + 124))?.state).toBe("seen");
    expect(of([sent, turn, { type: "reply", ts: T0 + 130, turn: "t1" }], "m1", main(T0 + 200))).toBeUndefined();
  });

  it("a running tool call gets longer before it counts as stalled", () => {
    const turn = { type: "turn" as const, id: "t1", ts: T0 + 1, lastTs: T0 + 4, ended: false, openTool: true };
    expect(of([sent, turn], "m1", main(T0 + 300))?.state).toBe("seen");
    expect(of([sent, turn], "m1", main(T0 + 604))?.state).toBe("stalled");
  });

  it("a turn that ended without a reply says so", () => {
    expect(of([sent, { type: "turn", id: "t1", ts: T0 + 1, lastTs: T0 + 9, ended: true }], "m1", main(T0 + 10))).toMatchObject({ state: "finished", text: "Finished without a reply", resend: true, ask: false });
  });

  it("stall line for the conversation", () => {
    expect(stallText({ lastTs: T0 }, T0 + 119)).toBeNull();
    expect(stallText({ lastTs: T0 }, T0 + 120)).toBe("Stalled · no activity for 2 min");
    expect(stallText({ lastTs: T0 }, T0 + 400)).toBe("Stalled · no activity for 6 min");
    expect(stallText({ lastTs: T0, openTool: true }, T0 + 400)).toBeNull();
  });

  it("ask text", () => {
    expect(askText("lapboard", "Status?")).toBe("No reply from lapboard to: Status?");
    expect(askText("x", "a".repeat(200)).length).toBe("No reply from x to: ".length + 80);
  });
});

describe("receipts from the timeline", () => {
  it("follows the real incident: echo, turn_start, a tool call and result, then silence", () => {
    let s = emptyThread();
    s = addPending(s, "Status?", "c-1", "main");
    expect(computeReceipts(entriesOf(s.items), main(T0)).receipts[0].state).toBe("sending");
    s = apply(s, ev("main", "message", T0, { role: "user", text: "Status?", source: "app", client_id: "c-1" }));
    const key = (s.items[0] as { key: string }).key;
    expect(of(entriesOf(s.items), key, main(T0 + 1))?.state).toBe("sent");
    s = apply(s, ev("main", "turn_start", T0 + 1, { actor: "aetheris" }, "t1"));
    s = apply(s, ev("main", "tool_call", T0 + 2, { call_id: "c", name: "workers", kind: "tool" }, "t1"));
    s = apply(s, ev("main", "tool_result", T0 + 3, { call_id: "c", output: "ok" }, "t1"));
    expect(of(entriesOf(s.items), key, main(T0 + 60))?.state).toBe("seen");
    expect(of(entriesOf(s.items), key, main(T0 + 123))?.state).toBe("stalled");
    // A live delta for the turn clears it.
    s = apply(s, { ts: T0 + 200, thread: "main", kind: "text_delta", turn: "t1", data: { block: 1, text: "Here" } });
    expect(of(entriesOf(s.items), key, main(T0 + 201))?.state).toBe("seen");
    s = apply(s, ev("main", "message", T0 + 202, { role: "assistant", text: "Here.", source: "aetheris" }, "t1"));
    expect(of(entriesOf(s.items), key, main(T0 + 400))).toBeUndefined();
  });

  it("a failed POST is Not sent; Aetheris → worker briefs and urgent deliveries are not the owner's", () => {
    let s = emptyThread();
    s = apply(s, ev("project:x", "message", T0, { role: "user", text: "brief", source: "aetheris" }));
    s = apply(s, ev("project:x", "message", T0 + 1, { role: "assistant", text: "fyi", source: "aetheris", urgency: "normal" }));
    expect(computeReceipts(entriesOf(s.items), proj(T0 + 500)).receipts).toEqual([]);
    s = addPending(s, "Hello?", "c-2", "project:x");
    s = markFailed(s, "c-2");
    expect(computeReceipts(entriesOf(s.items), proj(T0 + 500)).receipts[0]).toMatchObject({ state: "failed", text: "Not sent", retry: true });
  });

  it("history: an answered message shows nothing; an old unanswered one shows No reply yet", () => {
    let s = emptyThread();
    s = apply(s, ev("main", "message", T0, { role: "user", text: "a", source: "app" }));
    s = apply(s, ev("main", "turn_start", T0 + 1, { actor: "aetheris" }, "t1"));
    s = apply(s, ev("main", "message", T0 + 2, { role: "assistant", text: "b", source: "aetheris" }, "t1"));
    s = apply(s, ev("main", "turn_end", T0 + 3, { status: "done" }, "t1"));
    expect(computeReceipts(entriesOf(s.items), main(T0 + 9999)).receipts).toEqual([]);
    s = apply(s, ev("main", "message", T0 + 100, { role: "user", text: "Hello?", source: "app" }));
    expect(computeReceipts(entriesOf(s.items), main(T0 + 9999)).receipts[0].state).toBe("no_reply");
  });
});

describe("receipts with rows migrated from the old rooms (high ids, old ts)", () => {
  const thread = "project:docs";
  const mig = (role: string, ts: number, text: string): AeEvent => ev(thread, "message", ts, { role, text, migrated_from: { thread: "group:sam", id: 1 } });

  it("an old migrated reply doesn't answer the owner's newer message, and an old migrated message isn't the newest", () => {
    let s = emptyThread();
    s = apply(s, ev(thread, "message", T0, { role: "user", text: "are you there?", source: "app", client_id: "c1" }));
    // applied after (higher ids), but from long ago
    s = apply(s, mig("assistant", T0 - 86_400, "room reply"));
    s = apply(s, mig("user", T0 - 86_000, "room question"));
    const entries = entriesOf(s.items);
    const key = s.items.find((i) => i.type === "message" && i.message.text === "are you there?")!.key;
    expect(of(entries, key, proj(T0 + 10))?.state).toBe("sent");
    expect(of(entries, key, proj(T0 + 200))?.state).toBe("no_reply");
    // a genuine reply after it still clears the receipt
    s = apply(s, ev(thread, "message", T0 + 30, { role: "assistant", text: "yes" }));
    expect(of(entriesOf(s.items), key, proj(T0 + 200))).toBeUndefined();
  });
});
