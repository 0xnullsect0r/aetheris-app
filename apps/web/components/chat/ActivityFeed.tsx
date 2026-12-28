// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useCallback, useEffect, useState } from "react";
import { clock } from "@/components/chat/TurnBlock";
import { ActivityIcon, XIcon } from "@/components/icons";
import { unreadActivity, type ActivityEntry, type ThreadState } from "@/lib/timeline";

/**
 * The activity feed: the orchestrator's system notices (archived, resumed, a stuck or exited agent, a raw relay;
 * `notice` with `source: "activity"`, docs/protocol.md) kept out of the main chat. Newest first.
 */
export function ActivityList({ entries, limit }: { entries: ActivityEntry[]; limit?: number }) {
  if (!entries.length) return <p className="feed__empty">No activity yet.</p>;
  const shown = limit ? entries.slice(0, limit) : entries;
  return (
    <ul className="feed" aria-label="Activity">
      {shown.map((a) => (
        <li key={a.key} className="feed__row" data-level={a.level} data-urgency={a.urgency}>
          <span className="feed__time">{clock(a.ts)}</span>
          <span className="feed__text">{a.text}</span>
        </li>
      ))}
    </ul>
  );
}

const SEEN_KEY = "ae.activitySeen";

/** When the owner last looked at the feed (unix seconds), for the unread count. */
export function useActivitySeen(): [number, () => void] {
  const [seen, setSeen] = useState(0);
  useEffect(() => {
    setSeen(Number(localStorage.getItem(SEEN_KEY) ?? 0) || 0);
  }, []);
  const mark = useCallback(() => {
    const now = Date.now() / 1000;
    localStorage.setItem(SEEN_KEY, String(now));
    setSeen(now);
  }, []);
  return [seen, mark];
}

/** The main thread header's Activity button (phone layout) with its unread count. */
export function ActivityButton({ state, open, onToggle }: { state: ThreadState | undefined; open: boolean; onToggle: () => void }) {
  const [seen, mark] = useActivitySeen();
  const unread = open ? 0 : unreadActivity(state, seen);
  useEffect(() => {
    if (open) mark();
  }, [open, mark, state?.activity?.length]);
  return (
    <button type="button" className="icon-btn" aria-expanded={open} onClick={onToggle} aria-label={unread ? `Activity, ${unread} new` : "Activity"} title="Activity">
      <ActivityIcon /> <span className="hidden sm:inline">Activity</span>
      {unread ? <span className="badge feed__count">{unread > 99 ? "99+" : unread}</span> : null}
    </button>
  );
}

/** The phone layout's activity sheet, under the main thread header. */
export function ActivitySheet({ state, onClose }: { state: ThreadState | undefined; onClose: () => void }) {
  return (
    <div className="feed-sheet" role="region" aria-label="Activity">
      <div className="feed-sheet__head">
        <span className="eyebrow">Activity</span>
        <button type="button" className="icon-btn" data-variant="ghost" onClick={onClose} aria-label="Close activity"><XIcon /></button>
      </div>
      <ActivityList entries={state?.activity ?? []} />
    </div>
  );
}
