// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { describe, expect, it } from "vitest";
import { classify } from "@/lib/push";

const ev = (kind: string, data: Record<string, unknown>, thread = "main", id: number | undefined = 7) => ({ id, ts: 1, thread, kind, data });

describe("what gets pushed", () => {
  it("every message Aetheris writes, in any thread; not the owner's, not workers' chatter, not deltas", () => {
    expect(classify(ev("message", { role: "assistant", source: "aetheris", text: "**Done** — `v0.2.0` is out." }))).toMatchObject({ kind: "message", thread: "main", title: "Aetheris", body: "Done — v0.2.0 is out." });
    expect(classify(ev("message", { role: "assistant", source: "aetheris", text: "hi" }, "project:lapboard"))?.title).toBe("Aetheris · lapboard");
    expect(classify(ev("message", { role: "user", source: "app", text: "hi" }))).toBeNull();
    expect(classify(ev("message", { role: "assistant", source: "worker", text: "hi" }, "project:x"))).toBeNull();
    expect(classify(ev("text_delta", { text: "hi" }, "main", undefined))).toBeNull();
  });
  it("a question once (the project's copy), milestones from workers' notes only", () => {
    expect(classify(ev("question", { qid: "q1", project: "lapboard", question: "Ship it?" }, "project:lapboard"))).toMatchObject({ kind: "question", qid: "q1" });
    expect(classify(ev("question", { qid: "q2", project: "a", question: "?", options: ["Yes", "No", 3] }, "project:a"))?.options).toEqual(["Yes", "No"]);
    expect(classify(ev("question", { qid: "q1", project: "lapboard", question: "Ship it?" }, "main"))).toBeNull();
    expect(classify(ev("notice", { source: "worker_note", text: "v1.2 released" }, "project:inis"))).toMatchObject({ kind: "milestone", title: "inis" });
    expect(classify(ev("notice", { text: "Paused." }, "project:inis"))).toBeNull();
  });
  it("honours the owner's settings", () => {
    const off = { notifyMessages: false, notifyQuestions: false, notifyMilestones: false };
    expect(classify(ev("message", { role: "assistant", source: "aetheris", text: "hi" }), off)).toBeNull();
    expect(classify(ev("question", { qid: "q", question: "?" }, "project:a"), off)).toBeNull();
  });
  it("an image-only message still says something", () => {
    expect(classify(ev("message", { role: "assistant", source: "aetheris", text: "", attachments: [{ id: "a" }] }))?.body).toBe("Sent an image");
  });
});

describe("a guest writing in an agent's thread", () => {
  const g = (actor: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    ({ id: 9, ts: 1, thread: "project:lapboard", kind: "message", data: { role: "user", text: "Hi there", source: "group", actor, ...extra } });
  it("notifies the owner, titled with the guest and the agent", () => {
    expect(classify(g({ type: "guest", name: "Sam" }))).toMatchObject({ kind: "message", title: "Sam → lapboard", body: "Hi there", event_id: 9 });
    expect(classify(g({ type: "guest_agent", name: "Sam's Claude" }, { sender_tag: "Helper (via Sam's Claude)" }))?.title).toBe("Helper (via Sam's Claude) · AI → lapboard");
  });
  it("not for the owner's own messages, the main thread, or with messages off", () => {
    expect(classify(g({ type: "owner", name: "Owner" }))).toBeNull();
    expect(classify({ ...g({ type: "guest", name: "Sam" }), thread: "main" })).toBeNull();
    expect(classify(g({ type: "guest", name: "Sam" }), { notifyMessages: false, notifyQuestions: true, notifyMilestones: true })).toBeNull();
  });
});
