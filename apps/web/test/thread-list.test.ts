// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { describe, expect, it } from "vitest";
import { listLags, shareThreads } from "@/lib/thread-list";

const t = (id: string, state: string | null, kind = "project") => ({ id, kind, worker: state ? { state } : null });

describe("shareThreads", () => {
  it("keeps the old array when nothing changed", () => {
    const cur = [t("a", "running"), t("b", "idle")];
    expect(shareThreads(cur, JSON.parse(JSON.stringify(cur)))).toBe(cur);
  });
  it("keeps unchanged threads' objects and takes changed ones", () => {
    const cur = [t("a", "running"), t("b", "suspended")];
    const next = [t("a", "running"), t("b", "running")];
    const out = shareThreads(cur, next);
    expect(out).not.toBe(cur);
    expect(out[0]).toBe(cur[0]);
    expect(out[1]).toBe(next[1]);
  });
  it("takes a new list on first load, an added or a reordered thread", () => {
    const next = [t("a", "idle")];
    expect(shareThreads(null, next)).toBe(next);
    const cur = [t("a", "idle"), t("b", "idle")];
    expect(shareThreads(cur, [cur[1], cur[0]].map((x) => ({ ...x })))).not.toBe(cur);
    expect(shareThreads(cur, [...cur, t("c", "new")])).toHaveLength(3);
  });
});

describe("listLags", () => {
  const list = [t("project:a", "suspended"), t("project:b", "running"), t("project:c", "new"), t("main", "idle", "main"), t("project:d", null)];
  it("is true when an agent listed as not working shows activity", () => {
    expect(listLags(list, "project:a")).toBe(true);
    expect(listLags(list, "project:c")).toBe(true);
  });
  it("is false for a working agent, the main thread, no worker, or an unknown thread", () => {
    expect(listLags(list, "project:b")).toBe(false);
    expect(listLags(list, "main")).toBe(false);
    expect(listLags(list, "project:d")).toBe(false);
    expect(listLags(list, "project:x")).toBe(false);
    expect(listLags(null, "project:a")).toBe(false);
  });
});
