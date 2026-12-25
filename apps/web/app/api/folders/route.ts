// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { NextResponse } from "next/server";
import { z } from "zod";
import { isResponse, requireAdmin } from "@/lib/auth";
import { assignAgent, createFolder, deleteFolder, FolderError, folderTree, listFolders, moveFolder, renameFolder } from "@/lib/folders";
import { PROJECT_KEY } from "@/lib/grants";
import { knownProjects } from "@/lib/guest-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const id = z.string().min(1).max(80);
const name = z.string().min(1).max(60);
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), name, parent: id.nullable().optional() }),
  z.object({ action: z.literal("rename"), id, name }),
  z.object({ action: z.literal("move"), id, parent: id.nullable() }),
  z.object({ action: z.literal("delete"), id }),
  z.object({ action: z.literal("assign"), project: z.string().regex(PROJECT_KEY), folder: id.nullable() }),
]);

async function state() {
  const folders = listFolders();
  return { folders, tree: folderTree(folders), projects: await knownProjects().catch(() => []) };
}

/**
 * The owner's sidebar folders (docs/guests.md, "Sidebar folders"): GET the folders (flat, and as a tree) and the
 * agents to put in them; POST create / rename / move (into another folder, or the top: parent null) / delete (its
 * subfolders move up, its agents leave folders) / assign (an agent into a folder, or none). Owner only (as /api/guests).
 */
export async function GET(req: Request) {
  const o = await requireAdmin(req);
  if (isResponse(o)) return o;
  return NextResponse.json(await state(), { headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request) {
  const o = await requireAdmin(req);
  if (isResponse(o)) return o;
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: p.error.issues[0]?.message ?? "Bad request." }, { status: 400 });
  const b = p.data;
  const extra: Record<string, unknown> = {};
  try {
    if (b.action === "create") extra.id = createFolder(b.name, b.parent ?? null);
    else if (b.action === "rename") renameFolder(b.id, b.name);
    else if (b.action === "move") moveFolder(b.id, b.parent);
    else if (b.action === "delete") deleteFolder(b.id);
    else assignAgent(b.project, b.folder);
  } catch (e) {
    if (e instanceof FolderError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
  return NextResponse.json({ ok: true, ...extra, ...(await state()) }, { headers: { "cache-control": "no-store" } });
}
