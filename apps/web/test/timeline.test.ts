// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { describe, expect, it } from "vitest";
import { addPending, apply, emptyThread, fmtSeconds, fromOthers, gerundAt, labelTargets, nestSteps, senderLabel, targetNames, toTag, turnSummary, withoutAddressLine, type AeEvent, type ThreadState } from "@/lib/timeline";

let id = 0;
const ev = (kind: string, data: Record<string, unknown>, turn?: string, persisted = true, ts = 1000 + id): AeEvent => ({ ...(persisted ? { id: ++id } : {}), ts, thread: "main", kind, turn, data });
const run = (events: AeEvent[], s: ThreadState = emptyThread()) => events.reduce((acc, e) => apply(acc, e), s);

describe("turn summary", () => {
  const base = { seconds: 20, thinkingSeconds: 12, toolCalls: 3, bashCalls: 1, status: "done" as const };
  it("says it the Claude Code way, with plurals", () => {
    expect(turnSummary(base)).toBe("Thought for 12 s, ran 3 tool calls and 1 bash script");
    expect(turnSummary({ ...base, toolCalls: 1, bashCalls: 2 })).toBe("Thought for 12 s, ran 1 tool call and 2 bash scripts");
  });
  it("leaves out zero parts", () => {
    expect(turnSummary({ ...base, toolCalls: 0, bashCalls: 0 })).toBe("Thought for 12 s");
    expect(turnSummary({ ...base, thinkingSeconds: 0, toolCalls: 2, bashCalls: 0 })).toBe("Ran 2 tool calls");
    expect(turnSummary({ ...base, thinkingSeconds: 0, toolCalls: 0, bashCalls: 1 })).toBe("Ran 1 bash script");
    expect(turnSummary({ ...base, thinkingSeconds: 0, toolCalls: 0, bashCalls: 0 })).toBe("Worked for 20 s");
  });
  it("marks interrupted and failed turns", () => {
    expect(turnSummary({ ...base, status: "interrupted" })).toMatch(/· interrupted$/);
    expect(turnSummary({ ...base, status: "error" })).toMatch(/· failed$/);
  });
  it("formats seconds and minutes, never 0 s", () => {
    expect(fmtSeconds(0.2)).toBe("1 s");
    expect(fmtSeconds(64)).toBe("1 min 4 s");
    expect(fmtSeconds(120)).toBe("2 min");
  });
  it("starts with Combobulating", () => {
    expect(gerundAt(0)).toBe("Combobulating");
    expect(gerundAt(9)).not.toBe("Combobulating");
  });
});

describe("events → timeline", () => {
  it("groups a turn: live deltas, persisted blocks, tool call/result pairs, messages inside, end", () => {
    let s = run([ev("message", { role: "user", text: "hi", source: "app" }), ev("turn_start", { actor: "aetheris" }, "t1")]);
    s = run([ev("thinking_delta", { block: 0, text: "Let me " }, "t1", false), ev("thinking_delta", { block: 0, text: "check." }, "t1", false)], s);
    expect(s.turns.t1.liveThinking).toBe("Let me check.");
    s = run([ev("thinking", { block: 0, text: "Let me check.", seconds: 2 }, "t1")], s);
    expect(s.turns.t1.liveThinking).toBe("");
    s = run([ev("tool_call", { call_id: "c1", name: "Bash", kind: "bash", input: { command: "ls" }, summary: "List" }, "t1"), ev("tool_result", { call_id: "c1", output: "a\nb", is_error: false }, "t1")], s);
    s = run([ev("text_delta", { block: 1, text: "Done" }, "t1", false)], s);
    expect(s.turns.t1.liveText).toBe("Done");
    s = run([ev("message", { role: "assistant", text: "Done.", source: "aetheris" }, "t1"), ev("turn_end", { seconds: 4, thinking_seconds: 2, tool_calls: 0, bash_calls: 1, status: "done" }, "t1")], s);
    const t = s.turns.t1;
    expect(t.liveText).toBe("");
    expect(t.steps.map((x) => x.type)).toEqual(["thinking", "tool"]);
    expect(t.steps[1].type === "tool" && t.steps[1].result?.output).toBe("a\nb");
    expect(t.end?.bashCalls).toBe(1);
    expect(s.items.map((i) => i.type)).toEqual(["message", "turn"]);
    const turnItem = s.items[1];
    expect(turnItem.type === "turn" && turnItem.messages.map((m) => m.text)).toEqual(["Done."]);
  });

  it("applies each persisted event once (replay, paging and live overlap)", () => {
    const e = ev("message", { role: "assistant", text: "once" });
    const s = run([e, e, { ...e }]);
    expect(s.items).toHaveLength(1);
  });

  it("replaces an optimistic message by its echo (same client_id)", () => {
    let s = addPending(emptyThread(), "hello", "c-1", "main");
    expect(s.items[0].type === "message" && s.items[0].message.pending).toBe(true);
    s = run([ev("message", { role: "user", text: "hello", source: "app", client_id: "c-1" })], s);
    expect(s.items).toHaveLength(1);
    expect(s.items[0].type === "message" && s.items[0].message.pending).toBeFalsy();
  });

  it("puts an older page before newer items", () => {
    let s = run([ev("message", { role: "user", text: "new" }, undefined, true, 2000)]);
    s = run([ev("message", { role: "user", text: "old" }, undefined, true, 1500)], s);
    expect(s.items.map((i) => i.type === "message" && i.message.text)).toEqual(["old", "new"]);
  });

  it("creates a turn for steps that arrive before its turn_start, then orders it", () => {
    const s = run([ev("tool_call", { call_id: "x", name: "Read", input: {} }, "t9", true, 3001), ev("turn_start", { actor: "w1" }, "t9", true, 3000)]);
    expect(s.turns.t9.actor).toBe("w1");
    expect(s.turns.t9.started).toBe(3000);
    expect(s.items.filter((i) => i.type === "turn")).toHaveLength(1);
  });

  it("tracks questions and their answers", () => {
    const s = run([ev("question", { qid: "q1", question: "Go?", options: ["Yes", "No"], worker_id: "w1", project: "p" }), ev("question_answered", { qid: "q1", answer: "Yes", by: "owner" })]);
    expect(s.questions.q1.answer).toBe("Yes");
    expect(s.questions.q1.options).toEqual(["Yes", "No"]);
  });

  it("nests sub-agent calls under their parent", () => {
    const s = run([
      ev("tool_call", { call_id: "a", name: "Task", kind: "agent", input: {} }, "t2"),
      ev("tool_call", { call_id: "b", name: "Read", input: {}, parent: "a" }, "t2"),
      ev("tool_call", { call_id: "c", name: "Bash", kind: "bash", input: {} }, "t2"),
    ]);
    const tree = nestSteps(s.turns.t2.steps);
    expect(tree).toHaveLength(2);
    expect(tree[0].children).toHaveLength(1);
  });

  it("carries images on messages (any role) and tool results; junk entries are dropped", () => {
    const att = { id: "att_0123456789abcdef", name: "err.png", mime: "image/png", size: 10, width: 4, height: 3 };
    const s = run([
      ev("message", { role: "user", text: "", source: "app", attachments: [att, { nope: 1 }, "x"] }),
      ev("tool_call", { call_id: "r1", name: "Read", input: {} }, "t5"),
      ev("tool_result", { call_id: "r1", output: "", attachments: [att] }, "t5"),
      ev("message", { role: "assistant", text: "see", source: "worker", attachments: [att] }, "t5"),
    ]);
    const m = s.items.find((i) => i.type === "message");
    expect(m && m.type === "message" && m.message.attachments.map((a) => a.id)).toEqual(["att_0123456789abcdef"]);
    const step = s.turns.t5.steps[0];
    expect(step.type === "tool" && step.result?.attachments[0].width).toBe(4);
    const turn = s.items.find((i) => i.type === "turn");
    expect(turn && turn.type === "turn" && turn.messages[0].attachments).toHaveLength(1);
  });

  it("ignores unknown kinds and malformed data", () => {
    const s = run([ev("mystery", {}), ev("tool_result", { call_id: "nope" }, "t3"), ev("message", { role: 5, text: null })]);
    expect(s.items.some((i) => i.type === "message")).toBe(true);
  });
});

describe("rooms: who a message is from and to (docs/guests.md)", () => {
  const msg = (data: Record<string, unknown>) => {
    const s = run([ev("message", data)]);
    const it = s.items[0];
    if (it.type !== "message") throw new Error("not a message");
    return it.message;
  };

  it("keeps to, addresses, to_all, reply_to and the actor's name", () => {
    const m = msg({ role: "assistant", text: "Done", source: "worker", sender_tag: "Lgi (agent)", actor: { type: "agent", id: "lgi", name: "Lgi" }, to: "room", addresses: ["sam", { name: "sam-claude" }], to_all: true, reply_to: { type: "guest", id: 7, name: "Sam" } });
    expect(m.to).toBe("room");
    expect(m.addresses).toEqual(["sam", "sam-claude"]);
    expect(m.toAll).toBe(true);
    expect(m.replyTo).toEqual({ type: "guest", id: "7", name: "Sam", guestId: "7" });
    expect(m.actorType).toBe("agent");
    expect(m.actorName).toBe("Lgi");
    expect(m.actorId).toBe("lgi");
  });

  it("tags 'to <name>', or 'to you' for the viewer", () => {
    const reply = msg({ role: "assistant", text: "x", reply_to: { type: "guest", id: "g1", name: "Sam" } });
    expect(toTag(reply)).toBe("to Sam");
    expect(toTag(reply, { guest: "Sam" })).toBe("to you");
    expect(toTag(reply, { guest: "Beth" })).toBe("to Sam");
    const ai = msg({ role: "assistant", text: "x", reply_to: { type: "guest_agent", id: "t1", name: "Sam's Claude" } });
    expect(toTag(ai)).toBe("to Sam's Claude");
    expect(toTag(ai, { guest: "Sam" })).toBe("to Sam's Claude");
    const owner = msg({ role: "assistant", text: "x", reply_to: { type: "owner", name: "Ari" } });
    expect(toTag(owner)).toBe("to you");
    expect(toTag(owner, { guest: "Sam" })).toBe("to Ari");
  });

  it("falls back to the room's addressing only for room messages, never on plain thread messages", () => {
    expect(toTag(msg({ role: "user", text: "x", source: "app", to: "aetheris" }))).toBeNull();
    expect(toTag(msg({ role: "user", text: "x", actor: { type: "guest", name: "Sam" }, to: "aetheris" }))).toBe("to Aetheris");
    // the orchestrator's to: "agent" (for the thread's agent) and "people" (addresses name them) aren't targets
    expect(toTag(msg({ role: "user", text: "x", source: "group", actor: { type: "guest", name: "Sam" }, to: "agent" }))).toBeNull();
    expect(toTag(msg({ role: "user", text: "x", source: "group", actor: { type: "guest", name: "Sam" }, to: "people", addresses: ["beth"], to_names: ["Beth"] }))).toBe("to Beth");
    expect(toTag(msg({ role: "user", text: "x", actor: { type: "guest", name: "Sam" }, to: "lgi" }))).toBe("to lgi");
    expect(toTag(msg({ role: "user", text: "x", actor: { type: "guest", name: "Sam" }, to: "room" }))).toBeNull();
    expect(toTag(msg({ role: "user", text: "x", actor: { type: "guest", name: "Sam" }, to_all: true }))).toBe("to everyone");
  });

  it("tags a message without an actor when it names people, and says 'to you' for the viewer's own address", () => {
    // the owner's (or an agent's) plain thread message naming guests' addresses
    const ping = msg({ role: "assistant", text: "To: sam, sam-claude\nready?", addresses: ["sam", "sam-claude"], to_names: ["Sam", "Sam's Claude"] });
    expect(toTag(ping)).toBe("to Sam, Sam's Claude");
    expect(toTag(ping, { guest: "Sam", addresses: ["sam"] })).toBe("to you, Sam's Claude");
    expect(toTag(ping, { guest: "Beth", addresses: ["beth"] })).toBe("to Sam, Sam's Claude");
    expect(toTag(msg({ role: "assistant", text: "x", addresses: ["sam"] }), { guest: "Sam", addresses: ["sam"] })).toBe("to you");
    expect(toTag(msg({ role: "assistant", text: "x", addresses: ["sam-2"] }))).toBe("to sam-2");
    // still nothing on a plain message without addressing, nor from a bare `to` without an actor
    expect(toTag(msg({ role: "assistant", text: "x" }), { guest: "Sam", addresses: ["sam"] })).toBeNull();
    expect(toTag(msg({ role: "user", text: "x", source: "app", to: "lgi" }))).toBeNull();
  });

  it("names whom a message went to: the backend's to_names first, else ids mapped to display names", () => {
    const names: Record<string, string> = { "soc2-tenancy": "SOC2 tenancy", sam: "Sam", "sam-claude": "Sam's Claude" };
    const nameOf = (id: string) => names[id];
    const guest = { type: "guest", name: "Sam" };
    // an agent addressed by its project id
    const toAgent = msg({ role: "user", text: "x", actor: guest, to: "soc2-tenancy" });
    expect(targetNames(toAgent, nameOf)).toEqual(["SOC2 tenancy"]);
    // members' addresses
    const toPeople = msg({ role: "user", text: "x", actor: { type: "owner", name: "Ari" }, to: "sam,sam-claude", addresses: ["sam", "sam-claude"] });
    expect(targetNames(toPeople, nameOf)).toEqual(["Sam", "Sam's Claude"]);
    // unknown ids stay as they are; aetheris reads as Aetheris; the room and the worker name nobody
    expect(targetNames(msg({ role: "user", text: "x", actor: guest, to: "gone,aetheris" }), nameOf)).toEqual(["gone", "Aetheris"]);
    expect(targetNames(msg({ role: "user", text: "x", actor: guest, to: "room" }), nameOf)).toBeUndefined();
    expect(targetNames(msg({ role: "user", text: "x", actor: guest, to: "worker" }), nameOf)).toBeUndefined();

    const s = emptyThread();
    for (const [i, d] of [{ to: "soc2-tenancy" }, { to: "sam,sam-claude", addresses: ["sam", "sam-claude"] }, { to: "lgi", to_names: ["LGI (backend)"] }].entries()) {
      apply(s, { id: 100 + i, ts: 100 + i, thread: "group:g", kind: "message", data: { role: "user", text: "x", actor: guest, ...d } });
    }
    labelTargets(s, nameOf);
    const tags = s.items.map((it) => (it.type === "message" ? toTag(it.message, { guest: "Sam" }) : null));
    expect(tags).toEqual(["to SOC2 tenancy", "to Sam, Sam's Claude", "to LGI (backend)"]);
    // without a mapping, the raw ids still show (as before)
    expect(toTag(msg({ role: "user", text: "x", actor: guest, addresses: ["sam"] }))).toBe("to sam");
    // to_names wins over addresses, and to_all over both
    expect(toTag(msg({ role: "user", text: "x", actor: guest, addresses: ["sam"], to_names: ["Sam"] }))).toBe("to Sam");
    expect(toTag(msg({ role: "user", text: "x", actor: guest, to_all: true, to_names: ["Sam"] }))).toBe("to everyone");
  });

  it("a guest's message relayed into the owner's project thread is theirs, labelled with the sender", () => {
    const g = msg({ role: "user", text: "can you look?", source: "group", actor: { type: "guest", id: "g1", name: "Sam" } });
    expect(fromOthers(g)).toBe(true);
    expect(senderLabel(g)).toBe("Sam");
    const ai = msg({ role: "user", text: "status?", source: "group", actor: { type: "guest_agent", id: "t1", name: "Sam's Claude" } });
    expect(fromOthers(ai)).toBe(true);
    expect(senderLabel(ai)).toBe("Sam's Claude · AI");
    expect(senderLabel(msg({ role: "user", text: "x", source: "group", sender_tag: "Sam (AI)", actor: { type: "guest_agent" } }))).toBe("Sam (AI)");
    // the owner's own messages stay "You"
    expect(fromOthers(msg({ role: "user", text: "x", source: "app" }))).toBe(false);
    expect(fromOthers(msg({ role: "user", text: "x", source: "group", actor: { type: "owner", name: "Ari" } }))).toBe(false);
  });
});

describe("rows migrated from the old rooms (new high ids, original old ts, data.migrated_from)", () => {
  const thread = "project:docs";
  const m = (id: number, ts: number, text: string, migrated = false, role = "user"): AeEvent =>
    ({ id, ts, thread, kind: "message", data: { role, text, ...(migrated ? { migrated_from: { thread: "group:sam", id: id - 100 } } : {}) } });
  const texts = (s: ThreadState) => s.items.map((i) => (i.type === "message" ? i.message.text : i.type));

  it("the latest page renders by time; paging back by the lowest id skips and repeats nothing; live resumes past the highest id", () => {
    // ids 1..12 are native (ts = 1000 + 10*id); 120..122 were copied in by the migration with ts from long ago
    const native = Array.from({ length: 12 }, (_, k) => m(k + 1, 1000 + 10 * (k + 1), `n${k + 1}`));
    const migrated = [m(120, 100, "old a", true), m(121, 200, "old b", true), m(122, 300, "old c", true)];
    const all = [...native, ...migrated];
    // the backend pages by id: newest page = the 6 highest ids, `before` = the 6 below that, …
    const pageOf = (before: number | null, limit = 6) => {
      const below = all.filter((e) => before == null || e.id! < before).sort((a, b) => a.id! - b.id!);
      return { events: below.slice(-limit), more: below.length > limit };
    };
    let s = emptyThread();
    let p = pageOf(null);
    for (const e of p.events) s = apply(s, e);
    s.more = p.more;
    expect(texts(s)).toEqual(["old a", "old b", "old c", "n10", "n11", "n12"]);
    expect(s.oldestId).toBe(10);
    expect(s.newestId).toBe(122);
    let guard = 0;
    while (s.more && guard++ < 10) {
      p = pageOf(s.oldestId);
      // overlap with what is already shown (a retried page) is harmless
      for (const e of [...p.events, migrated[0]]) s = apply(s, e);
      s.more = p.more;
    }
    expect(texts(s)).toEqual(["old a", "old b", "old c", ...native.map((e) => (e.data as { text: string }).text)]);
    expect(s.items).toHaveLength(all.length);
    expect(s.oldestId).toBe(1);
    // the live stream resumes after the highest id (122), so a genuinely new message (123) is neither missed nor doubled
    expect(s.newestId).toBe(122);
    s = apply(s, m(123, 2000, "new"));
    s = apply(s, m(123, 2000, "new"));
    s = apply(s, m(122, 300, "old c", true));   // a replayed migrated row stays where it was, once
    expect(texts(s).slice(0, 3)).toEqual(["old a", "old b", "old c"]);
    expect(texts(s).at(-1)).toBe("new");
    expect(s.items).toHaveLength(all.length + 1);
    expect(s.newestId).toBe(123);
  });

  it("a migrated row arriving after the newest message (higher id) still goes to its place in time", () => {
    let s = emptyThread();
    s = apply(s, m(50, 5000, "latest"));
    s = apply(s, m(60, 400, "from the room", true, "assistant"));
    expect(texts(s)).toEqual(["from the room", "latest"]);
  });
});

describe("an agent's ping", () => {
  it("drops the To: line the address tag already shows", () => {
    const s = run([ev("message", { role: "assistant", text: "To: sam, sam-claude\nThe build passed.", addresses: ["sam", "sam-claude"] })]);
    const m = s.items.find((i) => i.type === "message" || i.type === "turn");
    const text = m?.type === "message" ? m.message.text : m?.type === "turn" ? m.messages[0].text : "";
    expect(text).toBe("The build passed.");
  });
  it("keeps it without addresses, and keeps prose that starts with To:", () => {
    const s = run([ev("message", { role: "assistant", text: "To: sam\nhi" })]);
    const m = s.items.find((i) => i.type === "message" || i.type === "turn");
    expect(m?.type === "message" ? m.message.text : m?.type === "turn" ? m.messages[0].text : "").toBe("To: sam\nhi");
    expect(withoutAddressLine("To: whom it may concern, hello")).toBe("To: whom it may concern, hello");
    expect(withoutAddressLine("To: @sam-claude\nok")).toBe("ok");
  });
});
