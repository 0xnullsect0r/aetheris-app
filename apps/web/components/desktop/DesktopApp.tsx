// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { stateWord, threadState } from "@/components/chat/ChatApp";
import { clock } from "@/components/chat/TurnBlock";
import type { ThreadInfo } from "@/components/chat/useAetheris";
import { modKey, WorkspaceContext, type App, type ControlAction, type PaneHandle, type Workspace } from "@/components/desktop/context";
import { Inspector } from "@/components/desktop/Inspector";
import { useMode } from "@/components/desktop/mode";
import { Palette, ShortcutSheet, type PaletteItem } from "@/components/desktop/Palette";
import { interruptible, Pane, titleOf } from "@/components/desktop/Pane";
import { Rail } from "@/components/desktop/Rail";
import { Splitter } from "@/components/desktop/Splitter";
import { PriorityPicker, PriorityPrompt, UsagePanel, UsageWidget } from "@/components/usage/Usage";
import { useControls } from "@/components/chat/useControl";
import type { AeEvent } from "@/lib/timeline";
import { shownUsage } from "@/lib/usage";
import { clampPanel, itemKeyForEvent, PANEL, searchMessages, snippetAround, workerCounts } from "@/lib/workspace";

interface Prefs {
  rail: boolean;
  insp: boolean;
  tools: boolean;
  /** Dragged widths in px (null: the default). */
  railW: number | null;
  inspW: number | null;
}
const DEFAULT_PREFS: Prefs = { rail: true, insp: true, tools: false, railW: null, inspW: null };
const PREFS_KEY = "ae:desk";
const SEEN_KEY = "ae:seen";

function loadPrefs(): Prefs {
  try {
    const v = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") as Partial<Prefs>;
    const w = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null);
    return { rail: v.rail !== false, insp: v.insp !== false, tools: v.tools === true, railW: w(v.railW), inspW: w(v.inspW) };
  } catch {
    return DEFAULT_PREFS;
  }
}

const CONFIRM: Partial<Record<ControlAction, string>> = {
  archive: "Archive this project? It leaves the list (find it under Archived) and Aetheris treats it as done. You can restore it.",
};
const DONE: Record<ControlAction, string> = { interrupt: "Interrupting", stop: "Stopping", pause: "Pausing", resume: "Resuming", archive: "Archiving", unarchive: "Restoring" };

const timeOf = (ts: number) => new Date(ts * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

/**
 * The desktop workspace (≥ 1100 px): a rail of threads, the transcript in the middle (or two side
 * by side), an inspector on the right and a status bar, all keyboard-driven, Claude Code style.
 * Same data layer as the phone layout (useAetheris, lib/timeline.ts).
 */
export function DesktopApp({ app, current }: { app: App; current: string }) {
  const router = useRouter();
  const mode = useMode();
  // the owner's controls over Aetheris (none for a guest: no provider)
  const controls = useControls();
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  useEffect(() => setPrefs(loadPrefs()), []);
  const setPref = useCallback((p: Partial<Prefs>) => {
    setPrefs((cur) => {
      const next = { ...cur, ...p };
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      return next;
    });
  }, []);
  const [turns, setTurns] = useState({ collapsed: false, epoch: 0 });
  const [selected, setSelected] = useState<Workspace["selected"]>(null);
  const [tab, setTab] = useState<"thread" | "tool">("thread");
  const [palette, setPalette] = useState<null | "go" | "split">(null);
  const [sheet, setSheet] = useState(false);
  const [usageOpen, setUsageOpen] = useState(false);
  const [picker, setPicker] = useState<"first" | "edit" | null>(null);
  const [split, setSplit] = useState<string | null>(null);
  const [focus, setFocus] = useState<0 | 1>(0);
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null);
  const [instance, setInstance] = useState("");
  const [lastEvent, setLastEvent] = useState<number | null>(null);
  const panes = [useRef<PaneHandle>(null), useRef<PaneHandle>(null)];
  const lastEsc = useRef(0);
  const lastG = useRef(0);

  const threads = app.threads;
  const infoOf = useCallback(
    (id: string): ThreadInfo | null => threads?.find((t) => t.id === id) ?? (id === "main" ? { id: "main", kind: "main", title: "Aetheris", worker: null, paused: false, pending_questions: 0, last: null } : null),
    [threads],
  );
  const shownSplit = split && split !== current ? split : null;
  const activeId = focus === 1 && shownSplit ? shownSplit : current;
  const activeInfo = infoOf(activeId);
  const active = panes[focus === 1 && shownSplit ? 1 : 0];

  useEffect(() => {
    void fetch("/api/instance").then((r) => (r.ok ? r.json() : null)).then((d: { name?: string } | null) => d?.name && setInstance(d.name)).catch(() => undefined);
  }, []);
  useEffect(() => app.subscribe((e: AeEvent) => setLastEvent(e.ts)), [app]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.err ? 6000 : 2600);
    return () => clearTimeout(t);
  }, [toast]);

  // Unread: a thread whose newest event is past what was on screen when the owner last looked.
  const [seen, setSeen] = useState<Record<string, number> | null>(null);
  useEffect(() => {
    if (!threads) return;
    setSeen((cur) => {
      let base = cur;
      if (!base) {
        try {
          base = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "null") as Record<string, number> | null;
        } catch {
          base = null;
        }
        // First run on this browser: everything counts as read.
        base ??= Object.fromEntries(threads.map((t) => [t.id, t.last?.event_id ?? 0]));
      }
      const next = { ...base };
      for (const id of [current, shownSplit]) {
        const t = id ? threads.find((x) => x.id === id) : null;
        if (t?.last && (next[t.id] ?? 0) < t.last.event_id) next[t.id] = t.last.event_id;
      }
      localStorage.setItem(SEEN_KEY, JSON.stringify(next));
      return next;
    });
  }, [threads, current, shownSplit]);
  const unread = useCallback((t: ThreadInfo) => !!seen && t.id !== current && t.id !== shownSplit && !!t.last && t.last.event_id > (seen[t.id] ?? 0), [seen, current, shownSplit]);

  const control = useCallback(
    async (thread: string, action: ControlAction) => {
      const name = titleOf(infoOf(thread));
      const msg = action === "stop" ? `Stop ${name}? This ends the agent now; whatever it was doing stops.` : CONFIRM[action];
      if (msg && !confirm(msg)) return;
      setToast({ text: `${DONE[action]} ${name}…` });
      const r = await app.control(thread, action);
      setToast(r.ok ? { text: String(r.data.text ?? `${DONE[action]} ${name}: done`) } : { text: String(r.data.error ?? "That didn't work."), err: true });
    },
    [app, infoOf],
  );

  const selectTool = useCallback(
    (thread: string, callId: string) => {
      setSelected({ thread, callId });
      setTab("tool");
      setPref({ insp: true });
    },
    [setPref],
  );

  const ws: Workspace = useMemo(
    () => ({ toolsCollapsed: prefs.tools, turns, showThinking: !!app.settings?.showThinking, selected, selectTool, control }),
    [prefs.tools, turns, app.settings?.showThinking, selected, selectTool, control],
  );

  // Thread order for Alt+↑/↓: the rail's (main, then live projects).
  const order = useMemo(() => {
    const live = (threads ?? []).filter((t) => !t.archived).map((t) => t.id);
    return mode.guest || live.includes("main") ? live : ["main", ...live];
  }, [threads, mode.guest]);
  const go = useCallback(
    (id: string) => {
      if (focus === 1 && shownSplit) setSplit(id);
      else router.push(mode.href(id));
    },
    [focus, shownSplit, router, mode],
  );
  const step = useCallback(
    (d: 1 | -1) => {
      const i = order.indexOf(activeId);
      go(order[(i + d + order.length) % order.length]);
    },
    [order, activeId, go],
  );
  const collapseAll = useCallback((collapsed: boolean) => setTurns((t) => ({ collapsed, epoch: t.epoch + 1 })), []);

  const onCommand = useCallback(
    (thread: string, name: string, arg: string) => {
      if (mode.guest) return;   // guests have no commands
      switch (name) {
        case "interrupt":
        case "pause":
        case "resume":
        case "archive":
        case "unarchive":
          void control(thread, name);
          return;
        case "ask":
          void app.send(thread, arg, "aetheris");
          return;
        case "help":
          setSheet(true);
          return;
      }
    },
    [control, app, mode.guest],
  );

  // The keyboard. Inputs handle their own keys first (the prompt's menu, the palette).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key;
      const target = e.target as HTMLElement | null;
      const typing = !!target?.closest?.("input, textarea, select, [contenteditable='true']");
      if (mod && !e.altKey && !e.shiftKey && key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((p) => (p ? null : "go"));
        return;
      }
      if (palette || sheet || document.querySelector(".lightbox")) return;
      const h = active.current;
      if (mod && !e.altKey && !e.shiftKey && key.toLowerCase() === "b") {
        e.preventDefault();
        setPref({ rail: !prefs.rail });
        return;
      }
      if (mod && !e.altKey && !e.shiftKey && key.toLowerCase() === "i") {
        e.preventDefault();
        setPref({ insp: !prefs.insp });
        return;
      }
      if ((e.ctrlKey && key === "Tab") || (e.altKey && !mod && (key === "ArrowUp" || key === "ArrowDown"))) {
        e.preventDefault();
        step(key === "ArrowUp" || (key === "Tab" && e.shiftKey) ? -1 : 1);
        return;
      }
      if (key === "Escape" && !typing && h?.cancelPick()) {
        e.preventDefault();
        return;
      }
      if (key === "Enter" && !typing && !mod && !e.shiftKey && h?.confirmPick()) {
        e.preventDefault();
        return;
      }
      if (key === "Escape") {
        if (!h) return;
        if (typing && !h.promptFocused()) {
          target?.blur();
          return;
        }
        if (h.canInterrupt()) {
          e.preventDefault();
          if (h.promptFocused() && h.promptText().trim()) {
            const now = Date.now();
            if (now - lastEsc.current < 900) {
              lastEsc.current = 0;
              void control(activeId, "interrupt");
            } else {
              lastEsc.current = now;
              h.armEsc();
            }
          } else void control(activeId, "interrupt");
          return;
        }
        if (tab === "tool") setTab("thread");
        return;
      }
      if (typing || mod || e.altKey) return;
      if (key === "/") {
        e.preventDefault();
        h?.focusPrompt();
      } else if (key === "?") {
        e.preventDefault();
        setSheet(true);
      } else if (key === "g") {
        const now = Date.now();
        if (now - lastG.current < 600) {
          h?.scroll("top");
          lastG.current = 0;
        } else lastG.current = now;
      } else if (key === "G" || key === "End") {
        e.preventDefault();
        h?.scroll("bottom");
      } else if (key === "Home") {
        e.preventDefault();
        h?.scroll("top");
      } else if (key === "j" || key === "PageDown") {
        e.preventDefault();
        h?.scroll("down");
      } else if (key === "k" || key === "PageUp") {
        e.preventDefault();
        h?.scroll("up");
      } else if (key === "o") {
        setPref({ tools: !prefs.tools });
      } else if (key === "z") {
        collapseAll(!turns.collapsed);
      } else if (/^[1-9]$/.test(key)) {
        if (h?.pick(Number(key))) e.preventDefault();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [palette, sheet, active, prefs, setPref, step, control, activeId, tab, collapseAll, turns.collapsed]);

  const mod = modKey();
  // The palette's message search: loaded threads only (older history loads as you scroll).
  // Scroll to an item once it's rendered (the thread may still be loading), then flash it.
  const flashWhenThere = useCallback((thread: string, keyOf: () => string | null) => {
    let tries = 0;
    const find = () => {
      const key = keyOf();
      const el = key ? document.getElementById(`it-${thread}-${key}`) : null;
      if (el) {
        el.scrollIntoView({ block: "center" });
        el.setAttribute("data-flash", "");
        setTimeout(() => el.removeAttribute("data-flash"), 1600);
      } else if (tries++ < 40) setTimeout(find, 150);
    };
    setTimeout(find, 50);
  }, []);
  // The palette's server-side search: every stored message, not only loaded ones (GET /app/v1/search).
  const searchOlder = useCallback(
    async (q: string): Promise<PaletteItem[]> => {
      const evs = (await app.searchAll(q)) ?? [];
      return evs
        .filter((e) => e.id != null && !app.states[e.thread]?.seen.has(e.id))
        .map((e) => {
          const d = e.data as { role?: string; text?: string; source?: string };
          const who = d.role === "user" ? "you" : d.source === "worker" ? "worker" : "Aetheris";
          return {
            id: `h:${e.id}`,
            group: "Older messages" as const,
            label: snippetAround(d.text ?? "", q),
            hint: `${e.thread === "main" ? "Aetheris" : titleOf(infoOf(e.thread))} · ${who} · ${new Date(e.ts * 1000).toLocaleDateString([], { month: "short", day: "numeric" })} ${clock(e.ts)}`,
            run: () => {
              go(e.thread);
              void app.loadUntil(e.thread, e.id!).then(() => flashWhenThere(e.thread, () => itemKeyForEvent(app.states[e.thread]?.items ?? [], e.id!)));
            },
          };
        });
    },
    [app, go, infoOf, flashWhenThere],
  );
  const searchHits = useCallback(
    (q: string): PaletteItem[] =>
      searchMessages(app.states, q).map((h) => ({
        id: `m:${h.thread}:${h.key}`,
        group: "Messages",
        label: h.snippet,
        hint: `${h.thread === "main" ? "Aetheris" : titleOf(infoOf(h.thread))} · ${h.who} · ${clock(h.ts)}`,
        run: () => {
          go(h.thread);
          flashWhenThere(h.thread, () => h.key);
        },
      })),
    [app.states, go, infoOf, flashWhenThere],
  );
  const paletteItems = useMemo((): PaletteItem[] => {
    const list = threads ?? [];
    const threadItems: PaletteItem[] = (mode.guest || list.some((t) => t.id === "main") ? list : [infoOf("main")!, ...list]).map((t) => {
      const st = threadState(t);
      return {
        id: `t:${t.id}`,
        group: "Threads",
        label: t.kind === "main" ? "Aetheris" : t.title,
        hint: [t.kind === "main" ? "main conversation" : t.kind !== "project" && st && st !== "none" ? stateWord(st) : "", t.kind !== "project" && t.archived ? "archived" : "", t.cwd ?? ""].filter(Boolean).join(" · "),
        dot: t.kind === "main" ? "main" : t.kind === "project" ? undefined : st,
        status: t.kind === "project" ? t : undefined,
        run: () => (palette === "split" ? (setSplit(t.id), setFocus(1)) : go(t.id)),
      };
    });
    if (palette === "split") return threadItems.filter((x) => x.id !== `t:${current}`);
    const a = activeInfo;
    const name = titleOf(a);
    const project = a?.kind === "project";
    const actions: PaletteItem[] = [];
    if (project && interruptible(a, app)) actions.push({ id: "interrupt", group: "Actions", label: `Interrupt ${name}`, keys: "Esc", run: () => void control(activeId, "interrupt") });
    if (project && !a?.archived && !a?.paused) actions.push({ id: "pause", group: "Actions", label: `Pause ${name}`, run: () => void control(activeId, "pause") });
    if (project && a?.paused) actions.push({ id: "resume", group: "Actions", label: `Resume ${name}`, run: () => void control(activeId, "resume") });
    if (project && !a?.archived) actions.push({ id: "archive", group: "Actions", label: `Archive ${name}`, run: () => void control(activeId, "archive") });
    if (project && a?.archived) actions.push({ id: "unarchive", group: "Actions", label: `Unarchive ${name}`, run: () => void control(activeId, "unarchive") });
    if (project && a?.worker && !a.archived) actions.push({ id: "stop", group: "Actions", label: `Stop the ${name} worker`, run: () => void control(activeId, "stop") });
    actions.push(
      { id: "focus", group: "Actions", label: "Focus the prompt", keys: "/", run: () => setTimeout(() => active.current?.focusPrompt(), 0) },
      { id: "rail", group: "Actions", label: prefs.rail ? "Hide the sidebar" : "Show the sidebar", keys: `${mod}+B`, run: () => setPref({ rail: !prefs.rail }) },
      { id: "insp", group: "Actions", label: prefs.insp ? "Hide the inspector" : "Show the inspector", keys: `${mod}+I`, run: () => setPref({ insp: !prefs.insp }) },
      { id: "tools", group: "Actions", label: prefs.tools ? "Show tool output" : "Collapse tool output", keys: "o", run: () => setPref({ tools: !prefs.tools }) },
      { id: "collapse", group: "Actions", label: "Collapse all finished turns", keys: "z", run: () => collapseAll(true) },
      { id: "expand", group: "Actions", label: "Expand all turns", keys: "z", run: () => collapseAll(false) },
      { id: "split", group: "Actions", label: "Split view: open a thread beside this one", run: () => setTimeout(() => setPalette("split"), 0) },
    );
    if (shownSplit) actions.push({ id: "unsplit", group: "Actions", label: "Close the split view", run: () => (setSplit(null), setFocus(0)) });
    actions.push(
      { id: "top", group: "Actions", label: "Scroll to the top", keys: "g g", run: () => active.current?.scroll("top") },
      { id: "bottom", group: "Actions", label: "Scroll to the bottom", keys: "G", run: () => active.current?.scroll("bottom") },
      { id: "keys", group: "Actions", label: "Keyboard shortcuts", keys: "?", run: () => setSheet(true) },
      { id: "settings", group: "Actions", label: "Open settings", run: () => router.push(mode.settingsHref) },
    );
    return [...threadItems, ...actions];
  }, [threads, palette, infoOf, go, current, activeInfo, app, control, activeId, prefs, mod, setPref, collapseAll, shownSplit, active, router, mode]);

  const counts = workerCounts(threads ?? []);
  const usage = shownUsage(threads?.find((t) => t.kind === "main")?.usage);
  // The workspace's top-right corner: the commands/keys/inspector buttons, there and nowhere else.
  // In the inspector's header while it shows, else in the right-most pane's header.
  const corner = (
    <span className="dk-corner">
      <button type="button" onClick={() => setPalette("go")} title="Commands"><span className="dk-key">{mod}+K</span><span className="dk-corner__word"> commands</span></button>
      <button type="button" onClick={() => setSheet(true)} title="Keyboard shortcuts"><span className="dk-key">?</span><span className="dk-corner__word"> keys</span></button>
      {!prefs.insp ? <button type="button" onClick={() => setPref({ insp: true })} title="Show the inspector"><span className="dk-key">{mod}+I</span><span className="dk-corner__word"> inspector</span></button> : null}
    </span>
  );
  // Column widths: dragged (Splitter) or the defaults; re-clamped to the window so the centre stays readable.
  const [vw, setVw] = useState(1440);
  useEffect(() => {
    const on = () => setVw(window.innerWidth);
    on();
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  const [drag, setDrag] = useState<{ railW?: number; inspW?: number }>({});
  const inspDefault = Math.min(PANEL.insp.max, Math.max(PANEL.insp.min, Math.round(vw * 0.24)));
  const railRaw = drag.railW ?? prefs.railW ?? PANEL.rail.def;
  const inspRaw = drag.inspW ?? prefs.inspW ?? inspDefault;
  const railW = prefs.rail ? clampPanel("rail", railRaw, vw, prefs.insp ? inspRaw : 0) : 52;
  const inspW = prefs.insp ? clampPanel("insp", inspRaw, vw, railW) : 0;
  const cols = `${railW}px minmax(0, 1fr)${prefs.insp ? ` ${inspW}px` : ""}`;
  const resize = (which: "railW" | "inspW") => (px: number, done: boolean) => {
    const v = clampPanel(which === "railW" ? "rail" : "insp", px, vw, which === "railW" ? inspW : railW);
    if (done) {
      setDrag({});
      setPref({ [which]: v });
    } else setDrag({ [which]: v });
  };

  return (
    <WorkspaceContext.Provider value={ws}>
      <div className="dk" style={{ gridTemplateColumns: cols }}>
        <Rail top={<PriorityPrompt u={usage} onChoose={() => setPicker("first")} />} threads={threads} current={current} split={shownSplit} unread={unread} open={prefs.rail} onToggle={() => setPref({ rail: !prefs.rail })} onPalette={() => setPalette("go")} />
        <main className="dk-center" data-split={shownSplit ? "" : undefined}>
          {app.backendDown && !threads ? (
            <div className="dt-empty">
              <p className="dt-empty__title">✗ Can&apos;t reach Aetheris</p>
              <p>The website is up, but the Aetheris backend isn&apos;t answering. Check that the aetheris service runs and that AETHERIS_API_URL and AETHERIS_APP_TOKEN match.</p>
              <button type="button" className="dk-btn" onClick={() => void app.reloadThreads()}>Try again</button>
            </div>
          ) : (
            <>
              <Pane key={`a:${current}`} ref={panes[0]} id={current} info={infoOf(current)} app={app} active={!shownSplit || focus === 0} onFocus={() => setFocus(0)} onCommand={onCommand} corner={!prefs.insp && !shownSplit ? corner : undefined} />
              {shownSplit ? (
                <Pane key={`b:${shownSplit}`} ref={panes[1]} id={shownSplit} info={infoOf(shownSplit)} app={app} active={focus === 1} onFocus={() => setFocus(1)} onCommand={onCommand} onClose={() => (setSplit(null), setFocus(0))} corner={!prefs.insp ? corner : undefined} />
              ) : null}
            </>
          )}
        </main>
        {prefs.rail ? <Splitter side="rail" width={railW} at={railW} min={PANEL.rail.min} max={PANEL.rail.max} label="Resize the sidebar" onChange={resize("railW")} onReset={() => setPref({ railW: null })} /> : null}
        {prefs.insp ? <Splitter side="insp" width={inspW} at={vw - inspW} min={PANEL.insp.min} max={PANEL.insp.max} label="Resize the inspector" onChange={resize("inspW")} onReset={() => setPref({ inspW: null })} /> : null}
        {prefs.insp ? <Inspector app={app} thread={activeId} info={activeInfo} tab={tab} setTab={setTab} onClose={() => setPref({ insp: false })} corner={corner} /> : null}
        <footer className="dk-status" role="status" aria-label="Status">
          {mode.guest?.backend === "pending" ? (
            // the orchestrator is behind (the rail's "Backend update pending" note): one calm state, not "reconnecting" too
            <span className="dk-status__conn" data-ok="pending">update pending</span>
          ) : <span className="dk-status__conn" data-ok={app.connected}>{app.connected ? "live" : "reconnecting"}</span>}
          <span className="dk-status__strong">{instance || "Aetheris"}</span>
          {controls?.available && controls.state?.hold.active ? <span className="dk-status__hold" role="alert">on hold</span> : null}
          {controls?.available && controls.state?.main.pending ? <span className="dk-status__flag">{controls.state.main.pending} waiting</span> : null}
          <span className="dk-status__sep" aria-hidden>│</span>
          <span><span className="dk-dot" data-state="running" aria-hidden /> {counts.running} running</span>
          <span><span className="dk-dot" data-state="background" aria-hidden /> {counts.background} background</span>
          <span><span className="dk-dot" data-state="idle" aria-hidden /> {counts.idle} idle</span>
          {counts.other ? <span className="dk-dim">{counts.other} other</span> : null}
          <span className="dk-status__sep" aria-hidden>│</span>
          <span data-hot={counts.questions > 0 || undefined}>{counts.questions} {counts.questions === 1 ? "question" : "questions"}</span>
          <span className="dk-status__sep" aria-hidden>│</span>
          <span>last event {lastEvent ? timeOf(lastEvent) : "–"}</span>
          {prefs.tools ? <span className="dk-status__flag">tool output collapsed</span> : null}
          {toast ? <span className="dk-status__toast" data-err={toast.err || undefined}>{toast.text}</span> : null}
          <span className="dk-status__right">
            {usage ? <UsageWidget u={usage} variant="bar" open={usageOpen} onToggle={() => setUsageOpen((o) => !o)} /> : null}
          </span>
        </footer>
      </div>
      {palette ? <Palette key={palette} items={paletteItems} search={palette === "split" ? undefined : searchHits} searchAll={palette === "split" || mode.guest ? undefined : searchOlder} placeholder={palette === "split" ? "Open which thread beside this one?" : "Jump to a thread, run a command, or search messages…"} onClose={() => setPalette(null)} /> : null}
      {sheet ? <ShortcutSheet onClose={() => setSheet(false)} /> : null}
      {usage && usageOpen ? <UsagePanel u={usage} threads={threads} act={app.usageAction} placement="corner" onClose={() => setUsageOpen(false)} onPriorities={() => (setUsageOpen(false), setPicker("edit"))} /> : null}
      {usage && picker ? <PriorityPicker u={usage} threads={threads} act={app.usageAction} first={picker === "first"} onClose={() => setPicker(null)} /> : null}
    </WorkspaceContext.Provider>
  );
}
