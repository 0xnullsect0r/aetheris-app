// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
/**
 * Real guest-in-agent-thread events (scrubbed: test/fixtures/guest-thread-events.json) through lib/timeline.ts: what the
 * owner's and the guest's views show (who wrote it, "to …", order), the way ChatApp / Transcript use these helpers.
 */
import { describe, expect, it } from "vitest";
import fixture from "./fixtures/guest-thread-events.json";
import { apply, emptyThread, fromOthers, senderLabel, toTag, type AeEvent, type Item, type Message, type ThreadState } from "@/lib/timeline";

const boot = fixture["acme-boot"] as AeEvent[];
const docker = fixture["acme-docker"] as AeEvent[];
const run = (events: AeEvent[], s: ThreadState = emptyThread()) => events.reduce((acc, e) => apply(acc, structuredClone(e)), s);

const itemTs = (i: Item) => (i.type === "message" ? i.message.ts : i.type === "turn" ? i.turn.started : i.type === "notice" ? i.notice.ts : i.question.ts);
/** Every message in display order (turn messages inside their turn). */
const messages = (s: ThreadState): Message[] => s.items.flatMap((i) => (i.type === "message" ? [i.message] : i.type === "turn" ? i.messages : []));
const byId = (s: ThreadState, id: number) => messages(s).find((m) => m.id === id)!;

/** The guest's viewer, as the guest UI passes it: their name and their own addresses (theirs and their AI's). */
const guest = { guest: "Sam", addresses: ["sam", "sam-claude"] };
/** ChatApp's "is this someone else's" rule for each view. */
const othersFor = (m: Message, v: typeof guest | null) =>
  v ? !m.pending && !((m.actorType === "guest" || m.actorType === "guest_agent") && m.senderTag === v.guest) : fromOthers(m);

describe("real guest-in-agent-thread events render", () => {
  it("shows every event once, in time order, though moved messages have newer ids than later ones", () => {
    for (const evs of [boot, docker]) {
      const s = run(evs);
      const ts = s.items.map(itemTs);
      expect(ts).toEqual([...ts].sort((a, b) => a - b));
      const ids = messages(s).map((m) => m.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.length).toBe(evs.filter((e) => e.kind === "message").length);
    }
    // acme-docker: 150075 (moved from the direct room) is served last but is the second oldest
    expect(messages(run(docker)).map((m) => m.id)).toEqual([150066, 150075, 150067, 150068, 150069]);
  });

  it("keeps moved messages once across replay and paging in any order", () => {
    const once = run(boot);
    const twice = run([...boot].reverse(), run(boot.slice(5)));
    expect(messages(twice).map((m) => m.id)).toEqual(messages(once).map((m) => m.id));
    const moved = boot.filter((e) => e.kind === "message" && e.data.migrated_from).map((e) => e.id);
    expect(moved).toEqual([150061, 150062, 150064]);
    for (const id of moved) expect(messages(twice).filter((m) => m.id === id)).toHaveLength(1);
    expect(twice.items.filter((i) => i.type === "notice")).toHaveLength(1);
  });

  it("the owner sees the guest's and the guest's AI's messages as theirs, with the right sender", () => {
    const s = run(boot);
    const g = byId(s, 150061);
    expect(othersFor(g, null)).toBe(true);
    expect(senderLabel(g)).toBe("Sam");
    expect(toTag(g)).toBeNull(); // `to: "agent"`: for the thread's agent, nothing to show
    const ai = byId(s, 150461);
    expect(othersFor(ai, null)).toBe(true);
    expect(senderLabel(ai)).toBe("Doorbell helper (via Sam's Claude) · AI");
    // the owner's own message and the agent's replies are not "others"
    for (const id of [150355, 150377, 150472, 150369]) expect(othersFor(byId(s, id), null)).toBe(false);
    // a moved agent note from the room (source group) is labelled with the agent
    const note = byId(run(docker), 150069);
    expect(othersFor(note, null)).toBe(true);
    expect(senderLabel(note)).toBe("acme-docker (agent)");
  });

  it("tags the agent's ping 'to Sam's Claude' for the owner and 'to you' for the guest", () => {
    const ping = byId(run(boot), 150369);
    expect(ping.addresses).toEqual(["sam-claude"]);
    expect(toTag(ping)).toBe("to Sam's Claude");
    expect(toTag(ping, guest)).toBe("to you");
    expect(toTag(ping, { guest: "Beth", addresses: ["beth"] })).toBe("to Sam's Claude");
    const note = byId(run(docker), 150069);
    expect(toTag(note)).toBe("to Sam, Sam's Claude");
    expect(toTag(note, guest)).toBe("to you");
    expect(toTag(note, { guest: "Sam", addresses: ["sam"] })).toBe("to you, Sam's Claude");
  });

  it("tags the agent's answer to the guest's AI, and nothing on plain thread messages", () => {
    const s = run(boot);
    const reply = byId(s, 150472);
    expect(reply.turn).toBe("t2cf907");
    expect(toTag(reply)).toBe("to Doorbell helper (via Sam's Claude)");
    expect(toTag(byId(s, 150355))).toBeNull();
    expect(toTag(byId(s, 150377))).toBeNull();
    expect(toTag(byId(s, 150355), guest)).toBeNull();
  });

  it("the guest sees their own messages as theirs and the agent's as others'", () => {
    const s = run(boot);
    expect(othersFor(byId(s, 150061), guest)).toBe(false);
    expect(othersFor(byId(s, 150064), guest)).toBe(false);
    expect(othersFor(byId(s, 150369), guest)).toBe(true);
    expect(othersFor(byId(s, 150472), guest)).toBe(true);
  });

  it("puts a turn without its turn_start (outside the page) at its first event", () => {
    const s = run(boot);
    expect(s.turns.tf6e161.started).toBe(1798196488.0);
    expect(s.turns.tf6e161.end?.toolCalls).toBe(3);
    expect(s.turns.t2cf907.label).toBe("builder wf3e4");
  });
});
