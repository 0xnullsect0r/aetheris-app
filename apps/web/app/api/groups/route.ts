// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { z } from "zod";
import { actorOf, isResponse, requireAdmin } from "@/lib/auth";
import { audit } from "@/lib/db";
import { requireFresh } from "@/lib/fresh";
import { adminState } from "@/lib/guest-admin";
import { ACTIONS, createGroup, deleteGroup, getGroup, GROUP_ID, listGroups, MODES, pushGroup, renameGroup, setAgents, setDefaultAgent, setParent, setPermission, setRules } from "@/lib/groups";
import { clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const gid = z.string().regex(GROUP_ID);
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), name: z.string().min(1).max(60), id: gid.optional() }),
  z.object({ action: z.literal("rename"), gid, name: z.string().min(1).max(60) }),
  z.object({ action: z.literal("delete"), gid }),
  z.object({ action: z.literal("agents"), gid, projects: z.array(z.string().max(80)).max(50) }),
  z.object({ action: z.literal("default"), gid, project: z.string().max(80).nullable() }),
  z.object({ action: z.literal("rules"), gid, rules: z.string().max(8000) }),
  z.object({ action: z.literal("parent"), gid, parent: gid.nullable() }),
  z.object({ action: z.literal("permission"), gid, subject: z.string().regex(/^(default|guest:\d+|token:\d+)$/), perm: z.enum(ACTIONS), mode: z.enum(MODES).nullable() }),
  z.object({ action: z.literal("sync"), gid: gid.optional() }),
]);

/** Owner admin for groups (docs/groups.md): the page's whole state, and changes (each pushed to the backend). */
export async function GET(req: Request) {
  const o = await requireAdmin(req);
  if (isResponse(o)) return o;
  return NextResponse.json(await adminState(), { headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request) {
  const o = await requireAdmin(req);
  if (isResponse(o)) return o;
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: p.error.issues[0]?.message ?? "Bad request." }, { status: 400 });
  const b = p.data;
  const ip = clientKey(req);
  const log = (action: string, detail: string, group: string | null) => audit(action, detail, ip, { actor: actorOf(o), group });
  if (b.action === "create") {
    if (b.id && getGroup(b.id)) return NextResponse.json({ error: "A group with that id exists." }, { status: 409 });
    let g;
    try {
      g = createGroup(b.name, b.id);
    } catch (e) {
      return NextResponse.json({ error: (e as Error).message }, { status: 400 });
    }
    log("group.created", g.name, g.id);
    await pushGroup(g.id);
    return NextResponse.json({ ok: true, group: g, state: await adminState() });
  }
  if (b.action === "sync") {
    const ids = b.gid ? [b.gid] : listGroups().map((g) => g.id);
    const ok = (await Promise.all(ids.map(pushGroup))).every(Boolean);
    return NextResponse.json({ ok, state: await adminState() });
  }
  const g = getGroup(b.gid);
  if (!g) return NextResponse.json({ error: "No such group." }, { status: 404 });
  if (b.action === "delete" || b.action === "rules" || b.action === "permission") {
    const denied = await requireFresh(req);
    if (denied) return denied;
  }
  switch (b.action) {
    case "rename":
      renameGroup(g.id, b.name);
      log("group.renamed", `${g.name} → ${b.name}`, g.id);
      break;
    case "delete":
      deleteGroup(g.id);
      log("group.deleted", g.name, g.id);
      break;
    case "agents":
      try {
        setAgents(g.id, b.projects);
      } catch (e) {
        return NextResponse.json({ error: (e as Error).message }, { status: 409 });
      }
      log("group.agents", b.projects.join(", "), g.id);
      break;
    case "default":
      try {
        setDefaultAgent(g.id, b.project);
      } catch (e) {
        return NextResponse.json({ error: (e as Error).message }, { status: 400 });
      }
      log("group.default_agent", b.project ?? "(none)", g.id);
      break;
    case "parent":
      try {
        setParent(g.id, b.parent);
      } catch (e) {
        return NextResponse.json({ error: (e as Error).message }, { status: 400 });
      }
      log("group.parent", b.parent ?? "(top level)", g.id);
      break;
    case "rules":
      setRules(g.id, b.rules);
      log("group.rules", `${b.rules.length} characters`, g.id);
      break;
    case "permission":
      setPermission(g.id, b.subject, b.perm, b.mode);
      log("group.permission", `${b.subject} ${b.perm}=${b.mode ?? "inherit"}`, g.id);
      break;
  }
  const synced = await pushGroup(g.id);
  return NextResponse.json({ ok: true, synced, state: await adminState() });
}
