// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { NextResponse } from "next/server";
import { bearer } from "@/lib/devices";
import { tokenFromRequest } from "@/lib/groups";
import { guestMcpServer } from "@/lib/guest-mcp";
import { clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

/**
 * The guests' MCP server (docs/guest-agent.md): Streamable HTTP, stateless (each request is its own server), and only
 * for an agent token (`Authorization: Bearer agt_…`). A guest's browser cookie, the owner, and device tokens get 401.
 */
async function handle(req: Request) {
  const b = bearer(req);
  const t = b?.startsWith("agt_") ? tokenFromRequest(req) : null;
  if (!t) return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: { "www-authenticate": 'Bearer realm="aetheris-rooms"' } });
  const server = guestMcpServer({ kind: "token", guest: t.guest, token: t.token, groups: t.groups }, clientKey(req), req.signal);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    req.signal.addEventListener("abort", () => void server.close());
  }
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
