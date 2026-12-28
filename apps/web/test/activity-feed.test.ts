import { describe, expect, it } from "vitest";
import { ACTIVITY_CAP, apply, cloneThread, emptyThread, isActivity, unreadActivity, type AeEvent } from "@/lib/timeline";

const ev = (id: number, kind: string, data: Record<string, unknown>, ts = id): AeEvent => ({ id, ts, thread: "main", kind, data });
const act = (id: number, text: string, extra: Record<string, unknown> = {}, ts = id) =>
  ev(id, "notice", { text, level: "info", source: "activity", urgency: "normal", ...extra }, ts);

describe("activity notices", () => {
  it("never become chat items; they go to the feed", () => {
    let s = emptyThread();
    s = apply(s, ev(1, "message", { role: "user", text: "hi" }));
    s = apply(s, act(2, "Archived usb-stick.", { kind: "archived" }));
    s = apply(s, act(3, "web-shop is stuck", { level: "warn", urgency: "urgent", push: true, kind: "stuck" }));
    expect(s.items.map((i) => i.type)).toEqual(["message"]);
    expect(s.activity?.map((a) => a.text)).toEqual(["web-shop is stuck", "Archived usb-stick."]);
    expect(s.activity?.[0]).toMatchObject({ level: "warn", urgency: "urgent", kind: "stuck", id: 3 });
    expect(isActivity(act(9, "x"))).toBe(true);
  });
  it("leaves other notices in the chat unchanged", () => {
    let s = emptyThread();
    s = apply(s, ev(1, "notice", { text: "Got it — holding", level: "info" }));
    s = apply(s, ev(2, "notice", { text: "milestone", level: "info", source: "worker_note", urgency: "normal" }));
    expect(s.items.map((i) => (i.type === "notice" ? i.notice.text : i.type))).toEqual(["Got it — holding", "milestone"]);
    expect(s.activity).toEqual([]);
  });
  it("keeps newest first across history paging, dedupes and caps", () => {
    let s = emptyThread();
    s = apply(s, act(50, "live"));
    // an older page arrives after the live event
    for (const id of [10, 11, 12]) s = apply(s, act(id, `old ${id}`));
    s = apply(s, act(11, "old 11"));   // replay
    expect(s.activity?.map((a) => a.text)).toEqual(["live", "old 12", "old 11", "old 10"]);
    for (let i = 100; i < 100 + ACTIVITY_CAP + 20; i++) s = apply(s, act(i, `n${i}`));
    expect(s.activity?.length).toBe(ACTIVITY_CAP);
    expect(s.activity?.[0].text).toBe(`n${100 + ACTIVITY_CAP + 19}`);
  });
  it("internal notices stay hidden even with the activity source", () => {
    const s = apply(emptyThread(), act(1, "anything", { kind: "background_turn" }));
    expect(s.activity).toEqual([]);
    expect(s.items).toEqual([]);
  });
  it("counts unread since a time and survives a clone", () => {
    let s = emptyThread();
    for (const id of [1, 2, 3]) s = apply(s, act(id, `a${id}`));
    const c = cloneThread(s);
    expect(c.activity).not.toBe(s.activity);
    expect(unreadActivity(c, 1)).toBe(2);
    expect(unreadActivity(undefined, 0)).toBe(0);
  });
});
