// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useRef } from "react";

/**
 * A drag handle on a column edge of the workspace. `side` says which panel it sizes: the rail (handle
 * on its right edge, dragging right widens it) or the inspector (handle on its left edge, dragging
 * left widens it). Arrow keys nudge by 16 px, Home/End jump to the limits, double-click resets.
 */
export function Splitter({ side, width, at, onChange, onReset, label, min, max }: {
  side: "rail" | "insp";
  width: number;
  /** The handle's x position in px from the left of the workspace. */
  at: number;
  onChange: (px: number, done: boolean) => void;
  onReset: () => void;
  label: string;
  min: number;
  max: number;
}) {
  const start = useRef<{ x: number; w: number } | null>(null);
  const sign = side === "rail" ? 1 : -1;
  return (
    <div
      className="dk-split"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      style={{ left: at - 3 }}
      onPointerDown={(e) => {
        e.preventDefault();
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, w: width };
        document.body.dataset.resizing = "";
      }}
      onPointerMove={(e) => {
        if (!start.current) return;
        onChange(start.current.w + sign * (e.clientX - start.current.x), false);
      }}
      onPointerUp={(e) => {
        if (!start.current) return;
        onChange(start.current.w + sign * (e.clientX - start.current.x), true);
        start.current = null;
        delete document.body.dataset.resizing;
      }}
      onPointerCancel={() => {
        start.current = null;
        delete document.body.dataset.resizing;
      }}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 64 : 16;
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          onChange(width + (e.key === "ArrowRight" ? sign : -sign) * step, true);
        } else if (e.key === "Home" || e.key === "End") {
          e.preventDefault();
          onChange(e.key === "Home" ? min : max, true);
        }
      }}
    />
  );
}
