import { describe, expect, it } from "vitest";
import { apply, emptyThread, isInternal, type AeEvent } from "@/lib/timeline";

const ev = (id: number, kind: string, data: Record<string, unknown>, turn?: string): AeEvent =>
  ({ id, ts: id, thread: "main", kind, data, ...(turn ? { turn } : {}) }) as AeEvent;

describe("internal turns never render", () => {
  it("hides injected system inputs, background-turn notices, job reports and other-lane notes", () => {
    expect(isInternal(ev(1, "message", { role: "system", text: "(system: worker events, not a message from Alex.)" }))).toBe(true);
    expect(isInternal(ev(2, "message", { role: "user", text: "(system: proactive loop tick)", source: "events" }))).toBe(true);
    expect(isInternal(ev(3, "notice", { text: "anything", kind: "background_turn", source: "activity" }))).toBe(true);
    expect(isInternal(ev(4, "notice", { text: "While you were away:\n• background job finished: Background job j72a3 done after 7s" }))).toBe(true);
    expect(isInternal(ev(5, "notice", { text: "<other-lane>\n[10:00 chat] hi\n</other-lane>" }))).toBe(true);
    expect(isInternal(ev(6, "internal:turn_end", { seconds: 4 }))).toBe(true);
  });
  it("keeps the owner, replies, questions and ordinary notices", () => {
    expect(isInternal(ev(7, "message", { role: "user", text: "how is the deploy?" }))).toBe(false);
    expect(isInternal(ev(8, "message", { role: "assistant", text: "The deploy is live." }))).toBe(false);
    expect(isInternal(ev(9, "notice", { text: "Archived **usb-stick**.", kind: "archived" }))).toBe(false);
    expect(isInternal(ev(10, "question", { qid: "q1", question: "Ship v2?" }))).toBe(false);
  });
  it("apply() drops them from the thread", () => {
    let s = emptyThread();
    s = apply(s, ev(1, "message", { role: "system", text: "(system: worker events ...)" }));
    s = apply(s, ev(2, "message", { role: "user", text: "hello?" }));
    const msgs = s.items.filter((i) => i.type === "message");
    expect(msgs.length).toBe(1);
  });
});
