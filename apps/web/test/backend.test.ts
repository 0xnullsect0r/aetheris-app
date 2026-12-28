// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { afterEach, describe, expect, it, vi } from "vitest";
import { forward, forwardPath, withOpening } from "@/lib/backend";

describe("only the app protocol is forwarded", () => {
  it("allows the documented routes with their methods", () => {
    expect(forwardPath(["threads"], "GET")).toBe("threads");
    expect(forwardPath(["search"], "GET")).toBe("search");
    expect(forwardPath(["search"], "POST")).toBe(null);
    expect(forwardPath(["threads", "project:lapboard", "events"], "GET")).toBe("threads/project%3Alapboard/events");
    expect(forwardPath(["threads", "main", "messages"], "POST")).toBe("threads/main/messages");
    expect(forwardPath(["questions", "q1", "answer"], "POST")).toBe("questions/q1/answer");
    expect(forwardPath(["stream"], "GET")).toBe("stream");
    expect(forwardPath(["voices"], "GET")).toBe("voices");
    expect(forwardPath(["voices"], "POST")).toBe(null);
  });
  it("refuses other methods, paths and traversal", () => {
    expect(forwardPath(["threads", "main", "messages"], "GET")).toBeNull();
    expect(forwardPath(["threads"], "POST")).toBeNull();
    expect(forwardPath(["ask"], "POST")).toBeNull();
    expect(forwardPath(["..", "ssh"], "POST")).toBeNull();
    expect(forwardPath(["threads", "a/../../ssh", "messages"], "POST")).toBe("threads/a%2F..%2F..%2Fssh/messages");
    expect(forwardPath([], "GET")).toBeNull();
  });
  it("forwards image uploads and downloads by id only", () => {
    expect(forwardPath(["attachments"], "POST")).toBe("attachments");
    expect(forwardPath(["attachments", "att_0123456789abcdef"], "GET")).toBe("attachments/att_0123456789abcdef");
    expect(forwardPath(["attachments"], "GET")).toBeNull();
    expect(forwardPath(["attachments", "../threads"], "GET")).toBeNull();
    expect(forwardPath(["attachments", "att_0123456789abcdef"], "POST")).toBeNull();
  });
});

describe("the voice assistant's requests reach the backend whole", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("forwards stt's profile and cleanup", async () => {
    process.env.AETHERIS_APP_TOKEN = "t";
    let seen = "";
    vi.stubGlobal("fetch", async (u: URL) => { seen = String(u); return Response.json({ text: "hi" }); });
    await forward(new Request("http://x/api/a/stt?profile=assistant&cleanup=1&evil=1", { method: "POST", headers: { "content-type": "audio/wav" }, body: new Uint8Array(8) }), "stt");
    const q = new URL(seen).searchParams;
    expect(q.get("profile")).toBe("assistant");
    expect(q.get("cleanup")).toBe("1");
    expect(q.has("evil")).toBe(false);
  });

  it("opens an event stream at once, before the backend's first ping", async () => {
    process.env.AETHERIS_APP_TOKEN = "t";
    const quiet = new ReadableStream<Uint8Array>({ start() {} });   // the backend: headers, then nothing for 15 s
    vi.stubGlobal("fetch", async () => new Response(quiet, { headers: { "content-type": "text/event-stream" } }));
    const res = await forward(new Request("http://x/api/a/stream"), "stream");
    const first = await res.body!.getReader().read();
    expect(new TextDecoder().decode(first.value)).toBe(": connected\n\n");
  });

  it("then passes the backend's bytes through unchanged", async () => {
    const enc = new TextEncoder();
    const src = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(enc.encode("event: x\ndata: {}\n\n")); c.close(); } });
    expect(await new Response(withOpening(src)).text()).toBe(": connected\n\nevent: x\ndata: {}\n\n");
  });
});
