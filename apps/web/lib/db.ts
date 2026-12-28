// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { pruneBackups } from "@/lib/backups";
import { seedFolders } from "@/lib/folder-seed";

/**
 * One SQLite file in DATA_DIR (default ./.data): the owner's sign-in (one person per instance),
 * passkeys, paired devices and app settings. The conversation itself lives in the Aetheris
 * backend; nothing of it is stored here.
 *
 * Migrations only add (one exception: groupsToGrants), so the previous image keeps running on the same file after a
 * rollback. The file is copied to DATA_DIR/backups before any migration runs on existing data.
 */
export type Migration = string | ((d: DatabaseSync, ctx: { backupDir?: string }) => void);
export const MIGRATIONS: Migration[] = [
  `
  CREATE TABLE owner (
    id             INTEGER PRIMARY KEY CHECK (id = 1),
    name           TEXT NOT NULL,
    pass_hash      TEXT NOT NULL,
    epoch          INTEGER NOT NULL DEFAULT 1,
    session_salt   TEXT NOT NULL,
    totp_secret    TEXT,
    totp_last_step INTEGER,
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL
  );
  CREATE TABLE passkeys (
    id          TEXT PRIMARY KEY,
    public_key  BLOB NOT NULL,
    counter     INTEGER NOT NULL DEFAULT 0,
    transports  TEXT NOT NULL DEFAULT '',
    name        TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    last_used   INTEGER
  );
  CREATE TABLE recovery_codes (code_hash TEXT PRIMARY KEY, used_at INTEGER);
  CREATE TABLE devices (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL,
    token_hash  TEXT NOT NULL UNIQUE,
    created_at  INTEGER NOT NULL,
    last_seen   INTEGER,
    last_ip     TEXT
  );
  CREATE TABLE pair_codes (code_hash TEXT PRIMARY KEY, name TEXT NOT NULL, expires_at INTEGER NOT NULL);
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE revoked_sessions (jti TEXT PRIMARY KEY, exp INTEGER NOT NULL);
  CREATE TABLE audit (
    id     INTEGER PRIMARY KEY,
    ts     INTEGER NOT NULL,
    action TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    ip     TEXT
  );
  CREATE INDEX audit_ts ON audit(ts);
  `,
  // Push (docs/push.md): a phone's UnifiedPush endpoint and its WebPush keys.
  `
  ALTER TABLE devices ADD COLUMN push_endpoint TEXT;
  ALTER TABLE devices ADD COLUMN push_p256dh TEXT;
  ALTER TABLE devices ADD COLUMN push_auth TEXT;
  ALTER TABLE devices ADD COLUMN push_failures INTEGER NOT NULL DEFAULT 0;
  `,
  // A phone's watch (Settings → Set up watch): which device made it, so setting the watch up again
  // replaces it instead of adding another device each time.
  `
  ALTER TABLE devices ADD COLUMN parent_id INTEGER;
  ALTER TABLE pair_codes ADD COLUMN parent_id INTEGER;
  `,
  // Device kinds and scopes (docs/protocol.md, "Devices"): a token is no longer full owner power.
  // Existing devices keep what they used (chat, status, notify); exec and context are granted
  // one by one, after a passkey. Optional expiry; caps = what a desktop reports it can do.
  `
  ALTER TABLE devices ADD COLUMN kind TEXT NOT NULL DEFAULT 'android';
  ALTER TABLE devices ADD COLUMN scopes TEXT NOT NULL DEFAULT 'chat status notify';
  ALTER TABLE devices ADD COLUMN expires_at INTEGER;
  ALTER TABLE devices ADD COLUMN caps TEXT NOT NULL DEFAULT '';
  ALTER TABLE devices ADD COLUMN rotated_at INTEGER;
  UPDATE devices SET kind = 'wear' WHERE parent_id IS NOT NULL OR name LIKE '% watch';
  ALTER TABLE pair_codes ADD COLUMN kind TEXT;
  ALTER TABLE pair_codes ADD COLUMN ttl_days INTEGER;
  `,
  // Guests and agent groups (docs/guests.md): people the owner invites to talk to the agents of some groups, in one
  // shared room per group; their own AI agents' tokens; per-group permissions. Audit rows say who and which group.
  `
  CREATE TABLE guests (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL,
    email       TEXT,
    pass_hash   TEXT,
    status      TEXT NOT NULL DEFAULT 'active',
    session_gen INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL,
    last_seen   INTEGER
  );
  CREATE TABLE guest_passkeys (
    id         TEXT PRIMARY KEY,
    guest_id   INTEGER NOT NULL REFERENCES guests(id) ON DELETE CASCADE,
    public_key BLOB NOT NULL,
    counter    INTEGER NOT NULL DEFAULT 0,
    transports TEXT NOT NULL DEFAULT '',
    name       TEXT,
    created_at INTEGER NOT NULL,
    last_used  INTEGER
  );
  CREATE TABLE invites (
    token_hash TEXT PRIMARY KEY,
    guest_id   INTEGER NOT NULL REFERENCES guests(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    used_at    INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE groups (
    id            TEXT PRIMARY KEY,
    name          TEXT NOT NULL,
    rules         TEXT NOT NULL DEFAULT '',
    default_agent TEXT,
    created_at    INTEGER NOT NULL
  );
  CREATE TABLE group_agents (
    group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    project  TEXT NOT NULL,
    PRIMARY KEY (group_id, project)
  );
  CREATE TABLE guest_groups (
    guest_id INTEGER NOT NULL REFERENCES guests(id) ON DELETE CASCADE,
    group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    PRIMARY KEY (guest_id, group_id)
  );
  CREATE TABLE guest_tokens (
    id         INTEGER PRIMARY KEY,
    guest_id   INTEGER NOT NULL REFERENCES guests(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    status     TEXT NOT NULL DEFAULT 'active',
    created_at INTEGER NOT NULL,
    expires_at INTEGER,
    last_used  INTEGER
  );
  CREATE TABLE guest_token_groups (
    token_id INTEGER NOT NULL REFERENCES guest_tokens(id) ON DELETE CASCADE,
    group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    PRIMARY KEY (token_id, group_id)
  );
  CREATE TABLE permissions (
    group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    subject  TEXT NOT NULL,
    action   TEXT NOT NULL,
    mode     TEXT NOT NULL,
    PRIMARY KEY (group_id, subject, action)
  );
  ALTER TABLE audit ADD COLUMN actor TEXT;
  ALTER TABLE audit ADD COLUMN group_id TEXT;
  CREATE INDEX audit_actor ON audit(actor);
  CREATE INDEX audit_group ON audit(group_id);
  `,
  // Guests' Web Push (docs/guests.md): the installed guest app's push subscriptions (iOS 16.4+ home-screen apps).
  `
  CREATE TABLE guest_push (
    endpoint   TEXT PRIMARY KEY,
    guest_id   INTEGER NOT NULL REFERENCES guests(id) ON DELETE CASCADE,
    p256dh     TEXT NOT NULL,
    auth       TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    failures   INTEGER NOT NULL DEFAULT 0
  );
  `,
  // Subgroups (docs/guests.md): a group may sit inside another (a guest's left nav nests it in its parent).
  `
  ALTER TABLE groups ADD COLUMN parent_id TEXT REFERENCES groups(id) ON DELETE SET NULL;
  `,
  // No more groups or rooms (Ari, 2026-12-24; docs/guests.md): a guest is granted agents directly and talks to each in
  // its own thread. Every guest gets the union of the agents of the groups they were in, with the same permissions,
  // rules and tokens; then the group tables go. The one migration that drops: the backup made before it
  // (DATA_DIR/backups) is the way back to an older image.
  groupsToGrants,
  // Sidebar folders (docs/guests.md, "Sidebar folders"): the owner's collapsible, nested drop-downs of agents, web-side
  // only (the orchestrator knows nothing of them). An agent is in at most one folder. Seeded from the old groups.
  (d, { backupDir }) => {
    d.exec(`
    CREATE TABLE folders (
      id         TEXT PRIMARY KEY,
      name       TEXT NOT NULL,
      parent_id  TEXT REFERENCES folders(id) ON DELETE SET NULL,
      position   INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE folder_agents (
      folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
      project   TEXT NOT NULL UNIQUE,
      PRIMARY KEY (folder_id, project)
    );
    `);
    const s = seedFolders(d, backupDir);
    if (s.from) console.log(`aetheris: ${s.folders} sidebar folders (${s.agents} agents) seeded from the old groups in ${s.from}`);
  },
];

const RANK: Record<string, number> = { allow: 0, ask: 1, deny: 2 };
/** The built-in modes when the migration ran (lib/grants.ts BUILTIN, frozen here): a group without a row had these. */
const BUILTIN_AT_V8: Record<string, string> = { answer: "allow", edit: "ask", push: "ask", deploy: "ask", outward: "deny", spend: "deny", new_work: "ask" };

/**
 * Groups → per-guest grants (exported for the tests). Per guest: the agents of all their groups (`guest_agents`), each
 * agent keeping its group's rules (agent rules) and the guest's mode in that group (their row, else the group
 * default; an action every agent agrees on becomes the guest's default, the rest per-agent rows). A token keeps its
 * agents (all of the guest's when its groups were all of the guest's) and its rows (the strictest across groups).
 * Migrated grants keep full history (the orchestrator's groups.full_history had both live groups; the owner can turn it off).
 */
export function groupsToGrants(d: DatabaseSync) {
  d.exec(`
  CREATE TABLE guest_agents (
    guest_id     INTEGER NOT NULL REFERENCES guests(id) ON DELETE CASCADE,
    project      TEXT NOT NULL,
    rules        TEXT NOT NULL DEFAULT '',
    full_history INTEGER NOT NULL DEFAULT 0,
    created_at   INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (guest_id, project)
  );
  CREATE TABLE guest_permissions (
    guest_id INTEGER NOT NULL REFERENCES guests(id) ON DELETE CASCADE,
    subject  TEXT NOT NULL,
    action   TEXT NOT NULL,
    mode     TEXT NOT NULL,
    PRIMARY KEY (guest_id, subject, action)
  );
  ALTER TABLE guests ADD COLUMN rules TEXT NOT NULL DEFAULT '';
  ALTER TABLE guest_tokens ADD COLUMN agents TEXT;
  `);
  const q = <T>(sql: string, ...p: SQLInputValue[]) => d.prepare(sql).all(...p) as T[];
  const ex = (sql: string, ...p: SQLInputValue[]) => d.prepare(sql).run(...p);
  const t = Math.floor(Date.now() / 1000);
  const groupAgents = (gid: string) => q<{ project: string }>("SELECT project FROM group_agents WHERE group_id = ? ORDER BY project", gid).map((r) => r.project);
  const perms = (gid: string, subject: string) => {
    const out: Record<string, string> = {};
    for (const r of q<{ action: string; mode: string }>("SELECT action, mode FROM permissions WHERE group_id = ? AND subject = ?", gid, subject)) out[r.action] = r.mode;
    return out;
  };
  for (const g of q<{ id: number }>("SELECT id FROM guests ORDER BY id")) {
    const gids = q<{ group_id: string }>("SELECT group_id FROM guest_groups WHERE guest_id = ? ORDER BY group_id", g.id).map((r) => r.group_id);
    if (!gids.length) continue;
    const rules = new Map<string, string[]>();
    const modes = new Map<string, Record<string, string>>();   // agent → action → mode
    for (const gid of gids) {
      const grp = (d.prepare("SELECT rules FROM groups WHERE id = ?").get(gid) as { rules: string } | undefined)?.rules?.trim() ?? "";
      const m = { ...perms(gid, "default"), ...perms(gid, `guest:${g.id}`) };
      for (const p of groupAgents(gid)) {
        if (grp && !(rules.get(p) ?? []).includes(grp)) rules.set(p, [...(rules.get(p) ?? []), grp]);
        const had = modes.get(p);
        if (!had) modes.set(p, { ...m });
        else {
          // two groups: the stricter, counting a group without a row as the built-in mode (not as "no opinion")
          for (const a of new Set([...Object.keys(had), ...Object.keys(m)])) {
            const x = had[a] ?? BUILTIN_AT_V8[a], y = m[a] ?? BUILTIN_AT_V8[a];
            if (x && y) had[a] = RANK[y] > RANK[x] ? y : x;
          }
        }
      }
    }
    const agents = [...modes.keys()].sort();
    for (const p of agents) ex("INSERT INTO guest_agents (guest_id, project, rules, full_history, created_at) VALUES (?, ?, ?, 1, ?)", g.id, p, (rules.get(p) ?? []).join("\n\n"), t);
    const actions = new Set(agents.flatMap((p) => Object.keys(modes.get(p)!)));
    for (const a of actions) {
      const vals = new Set(agents.map((p) => modes.get(p)![a]));
      if (vals.size === 1 && !vals.has(undefined as unknown as string)) ex("INSERT INTO guest_permissions (guest_id, subject, action, mode) VALUES (?, 'default', ?, ?)", g.id, a, [...vals][0]);
      else for (const p of agents) if (modes.get(p)![a]) ex("INSERT INTO guest_permissions (guest_id, subject, action, mode) VALUES (?, ?, ?, ?)", g.id, `agent:${p}`, a, modes.get(p)![a]);
    }
    for (const tok of q<{ id: number }>("SELECT id FROM guest_tokens WHERE guest_id = ?", g.id)) {
      const tg = q<{ group_id: string }>("SELECT group_id FROM guest_token_groups WHERE token_id = ?", tok.id).map((r) => r.group_id).filter((x) => gids.includes(x));
      const all = gids.every((x) => tg.includes(x));
      const mine = [...new Set(tg.flatMap(groupAgents))].sort();
      ex("UPDATE guest_tokens SET agents = ? WHERE id = ?", all ? null : JSON.stringify(mine), tok.id);
      const rows: Record<string, string> = {};
      for (const gid of tg) for (const [a, v] of Object.entries(perms(gid, `token:${tok.id}`))) if (!rows[a] || RANK[v] > RANK[rows[a]]) rows[a] = v;
      for (const [a, v] of Object.entries(rows)) ex("INSERT INTO guest_permissions (guest_id, subject, action, mode) VALUES (?, ?, ?, ?)", g.id, `token:${tok.id}`, a, v);
    }
  }
  d.exec(`
  DROP TABLE guest_token_groups;
  DROP TABLE permissions;
  DROP TABLE guest_groups;
  DROP TABLE group_agents;
  DROP TABLE groups;
  DELETE FROM settings WHERE key LIKE 'groups.sync.%';
  `);
  // the orchestrator gets every guest's snapshot once the server is up (lib/grants.ts, instrumentation.ts)
  if (q("SELECT 1 AS x FROM guests LIMIT 1").length) ex("INSERT INTO settings (key, value) VALUES ('guests.pushAll', '1') ON CONFLICT(key) DO UPDATE SET value = excluded.value");
}

declare global {
  var __aethDb: DatabaseSync | undefined;
}

export const dataDir = () => process.env.DATA_DIR || path.join(process.cwd(), ".data");

export function migrate(d: DatabaseSync, backupDir?: string): { from: number; to: number; backup: string | null } {
  d.exec("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)");
  const row = d.prepare("SELECT version FROM schema_version").get() as { version: number } | undefined;
  if (!row) d.exec("INSERT INTO schema_version (version) VALUES (0)");
  const version = row?.version ?? 0;
  let backup: string | null = null;
  if (version > 0 && version < MIGRATIONS.length && backupDir) {
    mkdirSync(backupDir, { recursive: true });
    const file = (d as unknown as { location?: () => string | null }).location?.();
    if (file) {
      backup = path.join(backupDir, `aetheris-v${version}-${Date.now()}.db`);
      d.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      copyFileSync(file, backup);
    }
  }
  for (let v = version; v < MIGRATIONS.length; v++) {
    d.exec("BEGIN IMMEDIATE");
    try {
      const m = MIGRATIONS[v];
      if (typeof m === "string") d.exec(m);
      else m(d, { backupDir });
      d.prepare("UPDATE schema_version SET version = ?").run(v + 1);
      d.exec("COMMIT");
    } catch (e) {
      d.exec("ROLLBACK");
      throw e;
    }
  }
  return { from: version, to: MIGRATIONS.length, backup };
}

function open(): DatabaseSync {
  const dir = dataDir();
  mkdirSync(dir, { recursive: true });
  const d = new DatabaseSync(path.join(dir, "aetheris-web.db"));
  d.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;");
  const backups = path.join(dir, "backups");
  const m = migrate(d, backups);
  if (m.backup) {
    console.log(`aetheris: database copied to ${m.backup} before migrating from version ${m.from}`);
    const gone = pruneBackups(backups);
    if (gone.length) console.log(`aetheris: removed ${gone.length} older database copies (${gone.join(", ")})`);
  }
  return d;
}

export function db(): DatabaseSync {
  globalThis.__aethDb ??= open();
  return globalThis.__aethDb;
}

/** For tests: drop the cached handle so the next db() opens DATA_DIR afresh. */
export function resetDb() {
  globalThis.__aethDb?.close();
  globalThis.__aethDb = undefined;
}

type P = SQLInputValue;
export const all = <T>(sql: string, ...p: P[]) => db().prepare(sql).all(...p).map((r) => ({ ...r })) as T[];
export const one = <T>(sql: string, ...p: P[]) => {
  const r = db().prepare(sql).get(...p);
  return (r ? { ...r } : undefined) as T | undefined;
};
export const run = (sql: string, ...p: P[]) => db().prepare(sql).run(...p);

export function tx<T>(fn: () => T): T {
  const d = db();
  d.exec("BEGIN IMMEDIATE");
  try {
    const r = fn();
    d.exec("COMMIT");
    return r;
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
}

export const now = () => Math.floor(Date.now() / 1000);

/** `who.group`: what the entry is about besides its actor: `guest:<id>`, or an agent (project) for a guest's message. */
export function audit(action: string, detail = "", ip?: string, who?: { actor?: string; group?: string | null }) {
  run("INSERT INTO audit (ts, action, detail, ip, actor, group_id) VALUES (?, ?, ?, ?, ?, ?)", now(), action, detail.slice(0, 1000), ip ?? null,
    who?.actor ?? null, who?.group ?? null);
  run("DELETE FROM audit WHERE ts < ?", now() - 365 * 86400);
}

/**
 * The owner's app settings, shared by the website and every paired phone (docs/protocol.md,
 * "Web-only endpoints"). Voice and dictation are off until the owner turns them on.
 */
export const DEFAULT_SETTINGS = {
  voiceReplies: false,
  dictation: false,
  showThinking: false,
  notifyQuestions: true,
  notifyMessages: true,
  notifyMilestones: true,
};
export type Settings = typeof DEFAULT_SETTINGS;

export const kvGet = (k: string): string | null => one<{ value: string }>("SELECT value FROM settings WHERE key = ?", k)?.value ?? null;
export const kvSet = (k: string, v: string) => run("INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", k, v);

export function getSettings(): Settings {
  const s: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const r of all<{ key: string; value: string }>("SELECT key, value FROM settings WHERE key LIKE 'app.%'")) {
    const k = r.key.slice(4);
    if (k in DEFAULT_SETTINGS) s[k] = JSON.parse(r.value);
  }
  return s as Settings;
}

/** Applies the known boolean keys of `patch`; anything else is ignored. */
export function setSettings(patch: Record<string, unknown>): Settings {
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in DEFAULT_SETTINGS) || typeof v !== typeof DEFAULT_SETTINGS[k as keyof Settings]) continue;
    run("INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", `app.${k}`, JSON.stringify(v));
  }
  return getSettings();
}
