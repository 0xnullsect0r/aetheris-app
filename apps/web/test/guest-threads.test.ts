// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { describe, expect, it } from "vitest";
import { byTime, eventsUrl, guestKeys, guestThreads, parseKey, targetNamer, threadKey, type GuestEvent, type GuestGroup } from "@/lib/guest-threads";
import { shownAgents, homeGroups } from "@/lib/group-tree";
import { apply, emptyThread } from "@/lib/timeline";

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

  it("a past agent's conversation (backend past_agents) shows read-only under its old group, even if the agent is now elsewhere", () => {
    const g2: GuestGroup[] = [
      { id: "andrew", name: "Andrew", parent_id: null, agents: [], past: [{ project: "sixinone-docker", title: "Sixinone Docker" }] },
      { id: "lackner", name: "Lackner", parent_id: null, agents: [{ project: "sixinone-docker", title: "Sixinone Docker", state: "idle" }] },
    ];
    const t = guestThreads(g2, { "andrew/sixinone-docker": [msg(1, "group:andrew/sixinone-docker", "old")] });
    const past = t.find((x) => x.id === "andrew/sixinone-docker")!;
    expect(past.readOnly).toBe(true);
    expect(past.title).toBe("Sixinone Docker");
    expect(past.last?.preview).toBe("old");
    expect(t.find((x) => x.id === "lackner/sixinone-docker")!.readOnly).toBe(false);
    const room = t.find((x) => x.id === "andrew")!;
    expect(room.agents).toEqual([]);
    expect(room.past).toEqual(["sixinone-docker"]);
    // the tree lists it under its old group too (past conversations aren't folded into the agent's home group)
    const tree = g2.map((g) => ({ id: g.id, name: g.name, parent_id: g.parent_id, agents: g.agents.map((a) => a.project), past: (g.past ?? []).map((a) => a.project) }));
    const home = homeGroups(tree);
    expect(shownAgents(tree[0], home)).toEqual(["sixinone-docker"]);
    expect(shownAgents(tree[1], home)).toEqual(["sixinone-docker"]);
    // and its history loads like any other conversation
    expect(guestKeys(g2)).toEqual(["andrew", "andrew/sixinone-docker", "lackner", "lackner/sixinone-docker"]);
    expect(eventsUrl("andrew/sixinone-docker")).toBe("/api/g/groups/andrew/agents/sixinone-docker/events");
    expect(eventsUrl("andrew")).toBe("/api/g/groups/andrew/events");
  });

  it("a past agent that is back in the group is a current one again", () => {
    const g2: GuestGroup[] = [{ id: "a", name: "A", parent_id: null, agents: [{ project: "x", title: "X", state: "idle" }], past: [{ project: "x", title: "X" }] }];
    const t = guestThreads(g2, {});
    expect(t.filter((x) => x.id === "a/x")).toHaveLength(1);
    expect(t.find((x) => x.id === "a/x")!.readOnly).toBe(false);
  });

  it("names message targets from the group's agents and members' addresses", () => {
    const g2: GuestGroup[] = [
      { id: "lgi", name: "LGI", parent_id: null, agents: [{ project: "soc2-tenancy", title: "SOC2 Tenancy", state: "idle" }], past: [{ project: "old", title: "Old Agent" }], addresses: [{ id: "andrew", name: "Andrew" }, { id: "andrew-claude", name: "Andrew's Claude" }] },
      { id: "web", name: "Web", parent_id: null, agents: [{ project: "site", title: "Site", state: "idle" }] },
    ];
    const n = targetNamer(g2, "lgi");
    expect(n("soc2-tenancy")).toBe("SOC2 Tenancy");
    expect(n("old")).toBe("Old Agent");
    expect(n("andrew")).toBe("Andrew");
    expect(n("andrew-claude")).toBe("Andrew's Claude");
    expect(n("aetheris")).toBe("Aetheris");
    expect(n("site")).toBe("Site");   // an agent of another of the guest's groups
    expect(n("nobody")).toBeUndefined();
  });

  it("history pages come by id but render by time: a copied-in page (high ids, old times) lands at the top, deduped", () => {
    const thread = "group:lgi/docs";
    // the newest page by id: 3 live messages then 2 rows copied in later (higher ids, older times)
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
