// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (the Aethero General Public License)
import { describe, expect, it } from "vitest";
import { forwardPath } from "@/lib/backend";

describe("only the app protocol is forwarded", () => {
  it("allows the documented routes with their methods", () => {
    expect(forwardPath(["threads"], "GET")).toBe("threads");
    expect(forwardPath(["threads", "project:lapboard", "events"], "GET")).toBe("threads/project%3Alapboard/events");
    expect(forwardPath(["threads", "main", "messages"], "POST")).toBe("threads/main/messages");
    expect(forwardPath(["questions", "q1", "answer"], "POST")).toBe("questions/q1/answer");
    expect(forwardPath(["stream"], "GET")).toBe("stream");
  });
  it("refuses other methods, paths and traversal", () => {
    expect(forwardPath(["threads", "main", "messages"], "GET")).toBeNull();
    expect(forwardPath(["threads"], "POST")).toBeNull();
    expect(forwardPath(["ask"], "POST")).toBeNull();
    expect(forwardPath(["..", "ssh"], "POST")).toBeNull();
    expect(forwardPath(["threads", "a/../../ssh", "messages"], "POST")).toBe("threads/a%2F..%2F..%2Fssh/messages");
    expect(forwardPath([], "GET")).toBeNull();
  });
});
