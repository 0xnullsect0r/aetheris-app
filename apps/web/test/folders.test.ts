// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
// Sidebar folders (docs/guests.md, "Sidebar folders"): seeding from the old groups, the owner's API, the threads'
// `folder`, a guest's folders, and the tree the sidebars draw.
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { groupByFolder, refChain } from "@/lib/folder-tree";

const jar = vi.hoisted(() => ({ cookie: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (jar.cookie && name === "ae_session" ? { name, value: jar.cookie } : undefined) }),
  headers: async () => new Headers(),
}));

const tmp = (p: string) => mkdtempSync(path.join(tmpdir(), p));
const q = (d: DatabaseSync, sql: string) => d.prepare(sql).all().map((r) => ({ ...r }));

/** A database as the v7 image left it (groups with subgroups), in `file`. */
async function v7(file: string, seed = true) {
  const { MIGRATIONS } = await import("@/lib/db");
  const d = new DatabaseSync(file);
  d.exec("CREATE TABLE schema_version (version INTEGER NOT NULL); INSERT INTO schema_version VALUES (7)");
  for (const m of MIGRATIONS.slice(0, 7)) d.exec(m as string);
  if (seed) d.exec(`
    INSERT INTO groups (id, name, created_at) VALUES ('andrew', 'Andrew', 1), ('lackner-lgi', 'Lackner/LGI', 1);
    UPDATE groups SET parent_id = 'andrew' WHERE id = 'lackner-lgi';
    INSERT INTO group_agents VALUES ('andrew', 'cei'), ('andrew', 'red-wagon-rentals'), ('andrew', 'soc2-tenancy'), ('andrew', 'sixinone-docker'),
      ('lackner-lgi', 'lackner-boot'), ('lackner-lgi', 'sixinone-docker');
  `);
  return d;
}

const LIVE = [
  { id: "andrew", name: "Andrew", parent_id: null, position: 0, agents: ["cei", "red-wagon-rentals", "soc2-tenancy"] },
  { id: "lackner-lgi", name: "Lackner/LGI", parent_id: "andrew", position: 1, agents: ["lackner-boot", "sixinone-docker"] },
];
const folders = (d: DatabaseSync) => q(d, "SELECT id, name, parent_id, position FROM folders ORDER BY position")
  .map((f) => ({ ...f, agents: q(d, `SELECT project FROM folder_agents WHERE folder_id = '${f.id}' ORDER BY project`).map((r) => r.project) }));

describe("seeding folders from the old groups", () => {
  it("an instance migrating from v7: the backup made before the groups went seeds the folders (deepest group wins)", async () => {
    const dir = tmp("aetheris-fold-");
    const d = await v7(path.join(dir, "aetheris-web.db"));
    const { migrate, MIGRATIONS } = await import("@/lib/db");
    const m = migrate(d, path.join(dir, "backups"));
    expect(m).toMatchObject({ from: 7, to: MIGRATIONS.length });
    expect(m.backup).toMatch(/aetheris-v7-\d+\.db$/);
    expect(q(d, "SELECT name FROM sqlite_master WHERE name IN ('groups', 'group_agents')")).toEqual([]);
    expect(folders(d)).toEqual(LIVE);
    d.close();
  });

  it("an instance already on v8 finds the newest backup that still has the groups; idempotent; a later run adds nothing", async () => {
    const dir = tmp("aetheris-fold-");
    const backups = path.join(dir, "backups");
    mkdirSync(backups);
    (await v7(path.join(backups, "aetheris-v7-1000.db"))).close();
    // an older backup with other groups, a newer one without groups (made before a later migration), junk
    const old = await v7(path.join(backups, "aetheris-v6-500.db"), false);
    old.exec("INSERT INTO groups (id, name, created_at) VALUES ('stale', 'Stale', 1)");
    old.close();
    const later = new DatabaseSync(path.join(backups, "aetheris-v8-2000.db"));
    later.exec("CREATE TABLE guests (id INTEGER)");
    later.close();
    const { writeFileSync } = await import("node:fs");
    writeFileSync(path.join(backups, "aetheris-v8-3000.db"), "not a database");

    const { MIGRATIONS } = await import("@/lib/db");
    const { seedFolders } = await import("@/lib/folder-seed");
    const d = new DatabaseSync(":memory:");
    (MIGRATIONS.at(-1) as (d: DatabaseSync, c: { backupDir?: string }) => void)(d, {});   // no backups: empty, no error
    expect(folders(d)).toEqual([]);
    expect(seedFolders(d, backups)).toMatchObject({ from: path.join(backups, "aetheris-v7-1000.db"), folders: 2, agents: 5 });
    expect(folders(d)).toEqual(LIVE);
    expect(seedFolders(d, backups)).toMatchObject({ from: null });
    expect(folders(d)).toEqual(LIVE);
    const empty = new DatabaseSync(":memory:");
    (MIGRATIONS.at(-1) as (d: DatabaseSync, c: { backupDir?: string }) => void)(empty, { backupDir: path.join(dir, "nowhere") });
    expect(folders(empty)).toEqual([]);
  });

  it("a v6 backup (no subgroups column) seeds flat folders", async () => {
    const dir = tmp("aetheris-fold-");
    const { MIGRATIONS } = await import("@/lib/db");
    const src = new DatabaseSync(path.join(dir, "aetheris-v6-1.db"));
    for (const m of MIGRATIONS.slice(0, 6)) src.exec(m as string);
    src.exec("INSERT INTO groups (id, name, created_at) VALUES ('fam', 'Family', 1); INSERT INTO group_agents VALUES ('fam', 'photos')");
    src.close();
    const d = new DatabaseSync(":memory:");
    d.exec("CREATE TABLE folders (id TEXT PRIMARY KEY, name TEXT NOT NULL, parent_id TEXT, position INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0); CREATE TABLE folder_agents (folder_id TEXT NOT NULL, project TEXT NOT NULL UNIQUE, PRIMARY KEY (folder_id, project))");
    const { seedFolders } = await import("@/lib/folder-seed");
    seedFolders(d, dir);
    expect(folders(d)).toEqual([{ id: "fam", name: "Family", parent_id: null, position: 0, agents: ["photos"] }]);
  });
});

describe("the folder tree the sidebars draw", () => {
  const ref = (path: string[], ids: string[]) => ({ id: ids.at(-1)!, path, ids });
  it("nests by folder, by name, items in the order given; loose items apart; the current thread's chain", () => {
    const items = [
      { id: "lackner-boot", folder: ref(["Andrew", "Lackner/LGI"], ["andrew", "lackner-lgi"]) },
      { id: "cei", folder: ref(["Andrew"], ["andrew"]) },
      { id: "loose" },
      { id: "z", folder: ref(["beta"], ["b"]) },
    ];
    const g = groupByFolder(items, (t) => t.folder);
    expect(g.loose.map((t) => t.id)).toEqual(["loose"]);
    expect(g.roots.map((r) => [r.id, r.name, r.items.map((t) => t.id)])).toEqual([["andrew", "Andrew", ["cei"]], ["b", "beta", ["z"]]]);
    expect(g.roots[0].children.map((c) => [c.id, c.items.map((t) => t.id)])).toEqual([["lackner-lgi", ["lackner-boot"]]]);
    expect(refChain(items[0].folder)).toEqual(["andrew", "lackner-lgi"]);
    expect(refChain(undefined)).toEqual([]);
    // a ref without ids nests by name
    expect(refChain({ id: "x", path: ["A", "B"] })).toEqual(["path:A", "x"]);
  });
});

const req = (url: string, body?: unknown) =>
  new Request(`http://aetheris.test${url}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "10.0.0.7" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const cookieOf = (res: Response) => /ae_session=([^;]*)/.exec(res.headers.get("set-cookie") ?? "")?.[1];

describe("the owner's folders API and where folders show", () => {
  beforeEach(async () => {
    process.env.DATA_DIR = tmp("aetheris-folders-");
    process.env.SECRET_KEY = "folders-test-secret-".padEnd(48, "x");
    process.env.PUBLIC_URL = "https://aetheris.example";
    process.env.AETHERIS_API_URL = "http://backend.test:8787";
    process.env.AETHERIS_APP_TOKEN = "app-token";
    (await import("@/lib/db")).resetDb();
    (await import("@/lib/ratelimit")).resetLimits();
    jar.cookie = undefined;
    vi.stubGlobal("fetch", async (url: string | URL) => {
      const u = String(url);
      if (/\/app\/v1\/guest\//.test(u)) return new Response("{}", { status: 404 });
      const body = /\/app\/v1\/threads(\?|$)/.test(u)
        ? { threads: [{ id: "main", kind: "main", title: "Aetheris" }, { id: "p:cei", kind: "project", project: "cei", title: "CEI" }, { id: "p:boot", kind: "project", project: "lackner-boot", title: "Boot" }, { id: "p:x", kind: "project", project: "x", title: "X" }] }
        : { ok: true };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    });
    const setup = await (await import("@/app/api/auth/setup/route")).POST(req("/api/auth/setup", { name: "Ari", password: "correct horse battery" }));
    jar.cookie = cookieOf(setup);
  });
  afterEach(() => vi.unstubAllGlobals());

  const api = async (body?: unknown) => {
    const m = await import("@/app/api/folders/route");
    return body === undefined ? m.GET(req("/api/folders")) : m.POST(req("/api/folders", body));
  };

  it("is the owner's only", async () => {
    jar.cookie = undefined;
    expect((await api()).status).toBe(401);
    expect((await api({ action: "create", name: "Andrew" })).status).toBe(401);
  });

  it("create, nest, rename, assign, move (never inside itself), delete; threads and a guest's agents carry the folder", async () => {
    let r = await (await api({ action: "create", name: "Andrew" })).json();
    expect(r.id).toBe("andrew");
    const lgi = (await (await api({ action: "create", name: "Lackner/LGI", parent: "andrew" })).json()).id;
    expect(lgi).toBe("lackner-lgi");
    expect((await (await api({ action: "create", name: "Andrew" })).json()).id).toBe("andrew-2");
    expect((await api({ action: "create", name: "  " })).status).toBe(400);
    expect((await api({ action: "create", name: "Kid", parent: "nope" })).status).toBe(400);
    await api({ action: "assign", project: "cei", folder: "andrew" });
    await api({ action: "assign", project: "lackner-boot", folder: "andrew-2" });
    r = await (await api({ action: "assign", project: "lackner-boot", folder: lgi })).json();   // moves: one folder per agent
    expect(r.folders.find((f: { id: string }) => f.id === "andrew-2").agents).toEqual([]);
    expect(r.tree.map((n: { id: string; children: { id: string }[] }) => [n.id, n.children.map((c) => c.id)])).toEqual([["andrew", ["lackner-lgi"]], ["andrew-2", []]]);
    expect(r.projects.map((p: { project: string }) => p.project)).toEqual(["cei", "lackner-boot", "x"]);
    expect((await api({ action: "move", id: "andrew", parent: lgi })).status).toBe(400);
    expect((await api({ action: "move", id: "andrew", parent: "andrew" })).status).toBe(400);
    expect((await api({ action: "assign", project: "../etc", folder: null })).status).toBe(400);
    await api({ action: "rename", id: "andrew-2", name: "Spare" });

    const threads = async () => {
      const m = await import("@/app/api/a/[...path]/route");
      return (await (await m.GET(req("/api/a/threads"), { params: Promise.resolve({ path: ["threads"] }) })).json()).threads as { id: string; folder?: unknown }[];
    };
    const t = await threads();
    expect(t.find((x) => x.id === "p:boot")!.folder).toEqual({ id: "lackner-lgi", path: ["Andrew", "Lackner/LGI"], ids: ["andrew", "lackner-lgi"] });
    expect(t.find((x) => x.id === "p:cei")!.folder).toEqual({ id: "andrew", path: ["Andrew"], ids: ["andrew"] });
    expect(t.find((x) => x.id === "p:x")!.folder).toBeUndefined();
    expect(t.find((x) => x.id === "main")!.folder).toBeUndefined();

    // a guest granted lackner-boot and x sees the folder names on the way to lackner-boot, nothing of cei or "Spare"
    const { guestAgentList } = await import("@/lib/guest-view");
    const g = await guestAgentList({ kind: "guest", guest: { id: 1, name: "Sam" }, agents: ["lackner-boot", "x"] } as unknown as Parameters<typeof guestAgentList>[0]);
    expect(g.agents.map((a) => [a.project, a.folder ?? null])).toEqual([
      ["lackner-boot", { id: "lackner-lgi", path: ["Andrew", "Lackner/LGI"], ids: ["andrew", "lackner-lgi"] }],
      ["x", null],
    ]);
    expect(JSON.stringify(g)).not.toMatch(/cei|Spare/);

    // deleting a folder: its subfolders move up, its agents leave folders
    r = await (await api({ action: "delete", id: "andrew" })).json();
    expect(r.folders.map((f: { id: string; parent_id: string | null; agents: string[] }) => [f.id, f.parent_id, f.agents])).toEqual([["lackner-lgi", null, ["lackner-boot"]], ["andrew-2", null, []]]);
    expect((await threads()).find((x) => x.id === "p:cei")!.folder).toBeUndefined();
    expect((await api({ action: "delete", id: "andrew" })).status).toBe(400);
  });
});
