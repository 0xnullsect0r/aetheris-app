// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import "server-only";
import { backendJson } from "@/lib/backend";
import { all } from "@/lib/db";

/**
 * The audit log (Settings → Audit): this server's entries (sign-ins, guests, grants, permissions, guest messages
 * and uploads, rate limits) merged with the orchestrator's guest entries (blocked tool calls, redactions, approvals,
 * injection flags, pings, wake-ups; GET /app/v1/guests-audit), newest first, filterable by guest and agent.
 * `group` is what an entry is about: an agent (a guest's message), or a group id in entries from before 2026-12-24.
 */
export interface AuditRow { ts: number; source: "web" | "backend"; action: string; actor: string | null; group: string | null; detail: string; ip: string | null }

type BEntry = { ts: number; action: string; guest_id?: string | null; group_id?: string | null; actor?: unknown; detail?: string };
/** The orchestrator's actor (a string, or {type, id, guest_id?}) as text: "guest:1", "guest_agent:3", "owner". */
const actorText = (a: unknown): string | null => {
  if (a == null) return null;
  if (typeof a === "string") return a;
  const o = a as { type?: string; id?: string | number };
  return o.type ? (o.id != null && o.id !== "" ? `${o.type}:${o.id}` : o.type) : JSON.stringify(a).slice(0, 80);
};

export async function auditRows(f: { guest?: number | null; group?: string | null; before?: number | null; limit?: number }): Promise<AuditRow[]> {
  const limit = Math.min(Math.max(f.limit ?? 200, 1), 5000);
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (f.guest != null) {
    where.push("(actor = ? OR group_id = ? OR actor LIKE ?)");
    args.push(`guest:${f.guest}`, `guest:${f.guest}`, `token:%`);
  }
  if (f.group) {
    where.push("group_id = ?");
    args.push(f.group);
  }
  if (f.before) {
    where.push("ts < ?");
    args.push(f.before);
  }
  const web = all<{ ts: number; action: string; actor: string | null; group_id: string | null; detail: string; ip: string | null }>(
    `SELECT ts, action, actor, group_id, detail, ip FROM audit ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY ts DESC, id DESC LIMIT ?`, ...args, limit)
    .filter((r) => f.guest == null || r.actor === `guest:${f.guest}` || r.group_id === `guest:${f.guest}` || tokenOf(r.actor, f.guest))
    .map((r): AuditRow => ({ ts: r.ts, source: "web", action: r.action, actor: r.actor, group: r.group_id?.startsWith("guest:") ? null : r.group_id, detail: r.detail, ip: r.ip }));
  const oldest = web.length ? web[web.length - 1].ts : 0;
  const b = await backendJson<{ entries?: BEntry[] }>(`groups-audit?after=${Math.max(0, oldest - 1)}`);
  const back = (b?.entries ?? [])
    .filter((e) => (!f.group || (e.detail ?? "").includes(f.group)) && (f.guest == null || String(e.guest_id ?? e.group_id ?? "") === String(f.guest)) && (!f.before || e.ts < f.before))
    .map((e): AuditRow => ({ ts: e.ts, source: "backend", action: e.action, actor: actorText(e.actor), group: null, detail: e.detail ?? "", ip: null }));
  return [...web, ...back].sort((x, y) => y.ts - x.ts).slice(0, limit);
}

/** A token's rows count as its guest's. */
function tokenOf(actor: string | null, guest: number): boolean {
  const m = /^token:(\d+)$/.exec(actor ?? "");
  if (!m) return false;
  return all<{ x: number }>("SELECT 1 AS x FROM guest_tokens WHERE id = ? AND guest_id = ?", Number(m[1]), guest).length > 0;
}

const cell = (v: unknown) => {
  const s = v == null ? "" : String(v);
  // CSV injection: a cell starting with = + - @ is text, not a formula
  const t = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

export function toCsv(rows: AuditRow[]): string {
  const head = "time,source,action,actor,about,detail,ip";
  return [head, ...rows.map((r) => [new Date(r.ts * 1000).toISOString(), r.source, r.action, r.actor, r.group, r.detail, r.ip].map(cell).join(","))].join("\n") + "\n";
}
