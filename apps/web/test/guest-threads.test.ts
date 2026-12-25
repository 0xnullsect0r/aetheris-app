// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { describe, expect, it } from "vitest";
import { pickedTo } from "@/components/guest/ToPicker";
import { peopleTo } from "@/components/guest/useGuestAetheris";
import { byTime, connState, eventsUrl, guestThreads, recipients, targetNamer, threadKey, type GuestAgent, type GuestEvent } from "@/lib/guest-threads";
import { addPending, apply, emptyThread, toTag } from "@/lib/timeline";

const agents: GuestAgent[] = [
  { project: "docs", title: "Docs", state: "idle", history: "own" },
  { project: "site", title: "Site", state: "working", history: "full", people: [{ id: "sam", name: "Sam" }, { id: "sam-claude", name: "Sam's Claude" }] },
];
const msg = (id: number, thread: string, text: string): GuestEvent => ({ id, ts: 1000 + id, thread, kind: "message", data: { role: "assistant", text } });

describe("a guest's threads (docs/guests.md)", () => {
  it("one thread per agent: the agent's own thread (project:<agent>), its id the agent key", () => {
    expect(threadKey("project:docs")).toBe("docs");
    expect(threadKey("main")).toBeNull();
    expect(threadKey("group:lgi")).toBeNull();
    expect(threadKey("group:lgi/docs")).toBeNull();
    expect(threadKey("project:")).toBeNull();
    expect(eventsUrl("soc2 tenancy")).toBe("/api/g/agents/soc2%20tenancy/events");
  });

  it("a flat list in grant order, no rooms, with state, history and each thread's last message", () => {
    const t = guestThreads(agents, { docs: [msg(3, "project:docs", "first"), msg(4, "project:docs", "second")] }, { docs: true });
    expect(t).toEqual([
      { id: "docs", title: "Docs", busy: true, last: { ts: 1004, preview: "second", event_id: 4 }, history: "own" },
      { id: "site", title: "Site", busy: true, last: null, history: "full" },
    ]);
    expect(guestThreads(agents, {}, { site: false })[1].busy).toBe(false);
  });

  it("names message targets from the agents and the people pinged in that thread", () => {
    const n = targetNamer(agents, "site");
    expect(n("docs")).toBe("Docs");
    expect(n("sam")).toBe("Sam");
    expect(n("sam-claude")).toBe("Sam's Claude");
    expect(n("aetheris")).toBe("Aetheris");
    expect(n("nobody")).toBeUndefined();
    expect(targetNamer(agents, "docs")("sam")).toBeUndefined();
  });

  it("history pages come by id but render by time: a copied-in page (high ids, old times) lands at the top, deduped", () => {
    const thread = "project:docs";
    // the newest page by id: 2 live messages then 2 rows copied in later (higher ids, older times: old room history)
    const newest: GuestEvent[] = [
      { id: 10, ts: 500, thread, kind: "message", data: { role: "user", text: "live 1" } },
      { id: 11, ts: 600, thread, kind: "message", data: { role: "assistant", text: "live 2" } },
      { id: 20, ts: 100, thread, kind: "message", data: { role: "user", text: "copied 1" } },
      { id: 21, ts: 200, thread, kind: "message", data: { role: "assistant", text: "copied 2" } },
    ];
    // the page before id 10 (older by id), overlapping one already seen
    const older: GuestEvent[] = [
      { id: 5, ts: 300, thread, kind: "message", data: { role: "user", text: "older 1" } },
      { id: 6, ts: 400, thread, kind: "message", data: { role: "assistant", text: "older 2" } },
      newest[0],
    ];
    let s = emptyThread();
    for (const e of byTime([...newest, ...older])) s = apply(s, e);
    const texts = s.items.map((i) => (i.type === "message" ? i.message.text : ""));
    expect(texts).toEqual(["copied 1", "copied 2", "older 1", "older 2", "live 1", "live 2"]);
    expect(s.oldestId).toBe(5);   // the next `before` cursor is the lowest id, not the oldest time
  });
});

describe("a guest thread's last message with migrated rows and older pages", () => {
  const thread = "project:docs";
  const e = (id: number, ts: number, text: string): GuestEvent => ({ id, ts, thread, kind: "message", data: { role: "user", text } });

  it("previews the newest by time but carries the highest id (the unread watermark), whatever the arrival order", () => {
    // newest page (by id) with migrated rows on top, then an older page appended after it
    const arrived = [e(10, 500, "live 1"), e(11, 600, "live 2"), e(20, 100, "copied 1"), e(21, 200, "copied 2"), e(5, 300, "older 1")];
    expect(guestThreads(agents, { docs: arrived })[0].last).toEqual({ ts: 600, preview: "live 2", event_id: 21 });
    // a genuinely new message: newer id and time, so it shows and counts as unread past 21
    expect(guestThreads(agents, { docs: [...arrived, e(22, 700, "new")] })[0].last).toEqual({ ts: 700, preview: "new", event_id: 22 });
  });
});

describe("the guest composer's To: picker and connection badge (docs/guests.md)", () => {
  const own = [{ id: "kim", name: "Kim" }, { id: "kim-claude", name: "Kim's Claude" }];
  it("offers the thread's people and the guest's own AI, never the guest, the agents or Aetheris", () => {
    const withMe: GuestAgent[] = [...agents.slice(0, 1), { ...agents[1], people: [...agents[1].people!, { id: "kim", name: "Kim" }, { id: "docs", name: "Docs" }, { id: "aetheris", name: "Aetheris" }] }];
    expect(recipients(withMe, "site", own, ["kim"])).toEqual([{ id: "sam", name: "Sam" }, { id: "sam-claude", name: "Sam's Claude" }, { id: "kim-claude", name: "Kim's Claude" }]);
    expect(recipients(agents, "docs", own, ["kim"])).toEqual([{ id: "kim-claude", name: "Kim's Claude" }]);
    expect(recipients(agents, "docs")).toEqual([]);
  });
  it("the picked recipient becomes the send's `to`; the agent (default) sends none", () => {
    const opts = recipients(agents, "site");
    expect(pickedTo(opts, "")).toEqual({});
    expect(pickedTo(opts, "sam")).toEqual({ to: "sam", name: "Sam" });
    expect(pickedTo(opts, "gone")).toEqual({});
    expect(peopleTo("worker")).toBeUndefined();
    expect(peopleTo(undefined)).toBeUndefined();
    expect(peopleTo("sam")).toBe("sam");
  });
  it("a pending note to people is tagged with whom it is to", () => {
    const s = addPending(emptyThread(), "hi", "c1", "site");
    const m = s.items[0].type === "message" ? s.items[0].message : null;
    Object.assign(m!, { to: "people", addresses: ["sam"], toNames: ["Sam"] });
    expect(toTag(m!, { guest: "Kim", id: 7, addresses: ["kim"] })).toBe("to Sam");
  });
  it("backend behind: one calm 'update pending', red offline only when the orchestrator can't be reached", () => {
    expect(connState("pending", false)).toMatchObject({ ok: "pending", label: "update pending" });
    expect(connState("pending", true).ok).toBe("pending");
    expect(connState("ok", true)).toMatchObject({ ok: "true", label: "live" });
    expect(connState("ok", false)).toMatchObject({ ok: "false", label: "offline" });
    expect(connState("down", false)).toMatchObject({ ok: "false", label: "offline" });
    expect(connState("down", true).ok).toBe("true");
  });
});
