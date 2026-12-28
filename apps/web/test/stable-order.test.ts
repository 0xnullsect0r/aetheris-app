// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FolderTree } from "@/components/chat/FolderTree";
import { stableOrder } from "@/lib/stable-order";

const ids = (l: { key: string }[]) => l.map((x) => x.key);

describe("stableOrder (a status tick never moves a row's DOM node)", () => {
  it("keeps the DOM order by key and carries the live order as CSS order", () => {
    const before = stableOrder(["cei", "lapboard", "aetheris"], (x) => x);
    const after = stableOrder(["lapboard", "aetheris", "cei"], (x) => x); // re-sorted by activity
    expect(ids(before)).toEqual(ids(after));
    expect(after.find((x) => x.key === "lapboard")!.order).toBe(0);
    expect(after.find((x) => x.key === "cei")!.order).toBe(2);
  });
  it("folder rows render in the same DOM order whatever the live order", () => {
    const html = (items: string[]) => renderToStaticMarkup(createElement(FolderTree<string>, {
      roots: [{ id: "f", name: "F", parent: null, items, children: [] }] as never,
      row: (t: string) => createElement("a", null, t), itemKey: (t: string) => t, storageKey: "k",
    }));
    const a = html(["b", "a", "c"]), b = html(["c", "b", "a"]);
    const dom = (h: string) => [...h.matchAll(/<a>(\w)<\/a>/g)].map((m) => m[1]);
    expect(dom(a)).toEqual(["a", "b", "c"]);
    expect(dom(b)).toEqual(["a", "b", "c"]);
    expect(b).toContain('style="order:0"><a>c</a>');
  });
});
