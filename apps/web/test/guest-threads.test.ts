// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { describe, expect, it } from "vitest";
import { guestThreads, parseKey, threadKey, type GuestEvent, type GuestGroup } from "@/lib/guest-threads";

const groups: GuestGroup[] = [
  { id: "lgi", name: "LGI", parent_id: null, agents: [{ project: "docs", title: "Docs", state: "idle" }] },
  { id: "web", name: "Web", parent_id: "lgi", agents: [{ project: "site", title: "Site", state: "working" }] },
  { id: "empty", name: "Empty", parent_id: null, agents: [] },
];
const msg = (id: number, thread: string, text: string): GuestEvent => ({ id, ts: 1000 + id, thread, kind: "message", data: { role: "assistant", text } });

describe("a guest's threads (docs/groups.md)", () => {
  it("maps backend threads to the guest's ids: the room and each agent conversation", () => {
    expect(threadKey("group:lgi")).toBe("lgi");
    expect(threadKey("group:lgi/docs")).toBe("lgi/docs");
    expect(threadKey("main")).toBeNull();
    expect(threadKey("project:x")).toBeNull();
    expect(threadKey("group:lgi/a/b")).toBeNull();
    expect(threadKey("group:lgi/")).toBeNull();
    expect(parseKey("lgi")).toEqual({ gid: "lgi", project: null });
    expect(parseKey("lgi/docs")).toEqual({ gid: "lgi", project: "docs" });
  });

  it("lists each group's shared room first, then its agents, with the parent path", () => {
    const t = guestThreads(groups, {});
    expect(t.map((x) => x.id)).toEqual(["lgi", "lgi/docs", "web", "web/site", "empty"]);
    const room = t.find((x) => x.id === "lgi")!;
    expect(room.kind).toBe("group");
    expect(room.title).toBe("LGI room");
    expect(t.find((x) => x.id === "web/site")!.path).toBe("LGI › Web");
    expect(t.find((x) => x.id === "web/site")!.busy).toBe(true);
  });

  it("a group with no agents still has its room", () => {
    const t = guestThreads(groups, {}).filter((x) => x.gid === "empty");
    expect(t).toHaveLength(1);
    expect(t[0].agents).toEqual([]);
  });

  it("shows an agent conversation that has events even when the agent isn't in the group's list", () => {
    const t = guestThreads(groups, { "lgi/old-agent": [msg(5, "group:lgi/old-agent", "hi")], "lgi/empty-list": [] });
    expect(t.map((x) => x.id)).toContain("lgi/old-agent");
    expect(t.map((x) => x.id)).not.toContain("lgi/empty-list");
    expect(t.find((x) => x.id === "lgi")!.agents).toEqual(["docs", "old-agent"]);
    expect(t.find((x) => x.id === "lgi/old-agent")!.title).toBe("old-agent");
  });

  it("the room's last message is its own, not an agent conversation's", () => {
    const t = guestThreads(groups, { lgi: [msg(3, "group:lgi", "room says")], "lgi/docs": [msg(4, "group:lgi/docs", "agent says")] });
    expect(t.find((x) => x.id === "lgi")!.last).toEqual({ ts: 1003, preview: "room says", event_id: 3 });
    expect(t.find((x) => x.id === "lgi/docs")!.last?.preview).toBe("agent says");
  });

  it("one agent, one conversation: an agent in a group and its subgroup shows under the subgroup", () => {
    const g2: GuestGroup[] = [groups[0], { ...groups[1], agents: [...groups[1].agents, { project: "docs", title: "Docs", state: "idle" }] }];
    const ids = guestThreads(g2, {}).map((x) => x.id);
    expect(ids).toContain("web/docs");
    expect(ids).not.toContain("lgi/docs");
  });
});
