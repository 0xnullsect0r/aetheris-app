// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)

/**
 * Events (docs/protocol.md) → what a thread shows: messages, turns with their activity,
 * questions and notices. Pure and framework-free: the web UI renders it, tests cover it, and the
 * Android app implements the same rules.
 */

export interface AeEvent {
  id?: number;
  ts: number;
  thread: string;
  kind: string;
  turn?: string | null;
  data: Record<string, unknown>;
}

/** An image sent either way (docs/protocol.md, "Images"). `url` is set on the owner's own pending uploads. */
export interface Attachment {
  id: string;
  name: string;
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  url?: string;
}

export function attachmentsOf(v: unknown): Attachment[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((a): a is Record<string, unknown> => !!a && typeof a === "object" && typeof (a as { id?: unknown }).id === "string")
    .map((a) => ({
      id: String(a.id),
      name: typeof a.name === "string" ? a.name : "image",
      mime: typeof a.mime === "string" ? a.mime : "image/png",
      size: typeof a.size === "number" ? a.size : 0,
      width: typeof a.width === "number" ? a.width : null,
      height: typeof a.height === "number" ? a.height : null,
    }))
    .slice(0, 16);
}

export interface ToolStep {
  type: "tool";
  callId: string;
  name: string;
  kind: "bash" | "tool" | "mcp" | "agent";
  summary: string;
  input: unknown;
  parent: string | null;
  result?: { output: string; isError: boolean; truncated: boolean; attachments: Attachment[] };
  ts: number;
}
export interface ThinkingStep {
  type: "thinking";
  text: string;
  seconds: number;
  ts: number;
}
export type Step = ToolStep | ThinkingStep;

export interface TurnEnd {
  seconds: number;
  thinkingSeconds: number;
  toolCalls: number;
  bashCalls: number;
  status: "done" | "error" | "interrupted";
  costUsd?: number;
}

export interface Turn {
  id: string;
  actor: string;
  label: string;
  started: number;
  /** The newest event of this turn (any kind, deltas too): a quiet open turn has stalled (lib/receipts.ts). */
  lastTs: number;
  steps: Step[];
  /** Thinking streaming right now (thinking_delta), cleared when the block is persisted. */
  liveThinking: string;
  /** Reply text streaming right now (text_delta), cleared when its message arrives. */
  liveText: string;
  end: TurnEnd | null;
}

export interface Message {
  key: string;
  id?: number;
  ts: number;
  role: "user" | "assistant" | "system";
  text: string;
  source: string;
  turn?: string;
  clientId?: string;
  pending?: boolean;
  failed?: boolean;
  urgency?: string;
  attachments: Attachment[];
  /** Guests in agent threads (docs/guests.md): who wrote it ("Guest A", "Ari", "Launcher (agent)") and what kind of sender. */
  senderTag?: string;
  actorType?: "owner" | "guest" | "guest_agent" | "agent" | "aetheris";
  /** The sender's id and name (`actor`), when the backend sends them. */
  actorId?: string;
  actorName?: string;
  /** The guest a guest's or their AI's message belongs to (`guest_id`, else `actor.guest_id`, else a guest actor's id). */
  guestId?: string;
  /** Whom it was addressed to (`to`; `addresses`: guests' addresses a ping names; `to_all` from the rooms era). */
  to?: string;
  addresses?: string[];
  toAll?: boolean;
  /** Display names of whom it was addressed to: the backend's `to_names` when sent, else what the client resolved from
   *  `to` / `addresses` (labelTargets). toTag prefers these to the raw ids. */
  toNames?: string[];
  /** Whom this answers (`reply_to`): "to Sam", "to Sam's Claude", "to you". */
  replyTo?: Party;
}

/** A person or agent named on a message (`actor`, `reply_to`). */
export interface Party {
  type: string;
  id?: string;
  name: string;
  /** For a guest or a guest's AI: whose (`guest_id`, a guest's own `id`, or the message's `guest_turn.guest_id`). */
  guestId?: string;
}

/** A guest reading their agent's thread: their name, their guest id (/api/g/me `guest.id`) and their own addresses. */
export interface GuestViewer { guest: string; id?: string | number; addresses?: string[] }

export interface Question {
  qid: string;
  workerId: string;
  project: string;
  question: string;
  options: string[];
  urgency: string;
  ts: number;
  answer?: string;
  by?: string;
}

export interface Notice {
  key: string;
  ts: number;
  text: string;
  level: "info" | "warn" | "error";
}

/** A system notice for the activity feed (`notice` with `source: "activity"`, docs/protocol.md): never a chat item. */
export interface ActivityEntry {
  key: string;
  id?: number;
  ts: number;
  text: string;
  level: "info" | "warn" | "error";
  urgency: string;
  kind?: string;
}

/** How many activity entries a thread keeps (newest first). */
export const ACTIVITY_CAP = 200;

export type Item =
  | { type: "message"; key: string; message: Message }
  | { type: "turn"; key: string; turn: Turn; messages: Message[] }
  | { type: "question"; key: string; question: Question }
  | { type: "notice"; key: string; notice: Notice };

export interface ThreadState {
  /** Every item, oldest first. Turn-bound assistant messages live inside their turn. */
  items: Item[];
  turns: Record<string, Turn>;
  questions: Record<string, Question>;
  /** Event ids already applied (dedupe across paging, replay and live). */
  seen: Set<number>;
  oldestId: number | null;
  newestId: number | null;
  more: boolean;
  /** An older page is on its way (scroll-up paging). */
  loadingOlder?: boolean;
  /** Activity notices (main), newest first, at most ACTIVITY_CAP. */
  activity?: ActivityEntry[];
}

export const emptyThread = (): ThreadState => ({ items: [], turns: {}, questions: {}, seen: new Set(), oldestId: null, newestId: null, more: true, activity: [] });

/** A `notice` for the activity feed rather than the chat. */
export const isActivity = (e: Pick<AeEvent, "kind" | "data">) => e.kind === "notice" && (e.data ?? {}).source === "activity";

const levelOf = (v: unknown): Notice["level"] => (v === "warn" || v === "error" ? v : "info");

/** Adds one activity notice to the feed: newest first (by time, then id), capped. */
function addActivity(s: ThreadState, e: AeEvent) {
  const d = e.data ?? {};
  const a: ActivityEntry = {
    key: e.id != null ? `a:${e.id}` : `a:${e.ts}:${str(d.text).slice(0, 40)}`,
    id: e.id,
    ts: e.ts,
    text: str(d.text),
    level: levelOf(d.level),
    urgency: str(d.urgency, "normal"),
    kind: str(d.kind) || undefined,
  };
  const list = (s.activity ??= []);
  if (list.some((x) => x.key === a.key)) return;
  let i = 0;
  while (i < list.length && (list[i].ts > a.ts || (list[i].ts === a.ts && (list[i].id ?? 0) > (a.id ?? 0)))) i++;
  if (i >= ACTIVITY_CAP) return;
  list.splice(i, 0, a);
  if (list.length > ACTIVITY_CAP) list.length = ACTIVITY_CAP;
}

/** Activity entries newer than `since` (unix seconds), for an unread count. */
export const unreadActivity = (s: Pick<ThreadState, "activity"> | undefined, since: number) => (s?.activity ?? []).filter((a) => a.ts > since).length;

const str = (v: unknown, d = "") => (typeof v === "string" ? v : d);
const num = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);

function newTurn(id: string, ts: number, actor = "", label = ""): Turn {
  return { id, actor, label, started: ts, lastTs: ts, steps: [], liveThinking: "", liveText: "", end: null };
}

/** Finds (or makes, at the end) the turn item for `id`. */
function turnItem(s: ThreadState, id: string, ts: number): Extract<Item, { type: "turn" }> {
  let t = s.turns[id];
  if (!t) {
    t = newTurn(id, ts);
    s.turns[id] = t;
    insertByTs(s, { type: "turn", key: `turn:${id}`, turn: t, messages: [] });
  }
  return s.items.find((i) => i.type === "turn" && i.turn.id === id) as Extract<Item, { type: "turn" }>;
}

/** Items stay in time order; an older page inserts before newer items. */
function insertByTs(s: ThreadState, item: Item) {
  const ts = itemTs(item);
  let i = s.items.length;
  while (i > 0 && itemTs(s.items[i - 1]) > ts) i--;
  s.items.splice(i, 0, item);
}

function itemTs(i: Item): number {
  switch (i.type) {
    case "message":
      return i.message.ts;
    case "turn":
      return i.turn.started;
    case "question":
      return i.question.ts;
    case "notice":
      return i.notice.ts;
  }
}

/**
 * Applies one event. Mutates and returns `s` (callers clone first when they need immutability;
 * the UI wraps this in a reducer that copies the top-level object).
 */
export function apply(s: ThreadState, e: AeEvent): ThreadState {
  const out = applyOne(s, e);
  const t = e.turn ? out.turns[e.turn] : undefined;
  if (t && e.ts > t.lastTs) t.lastTs = e.ts;
  return out;
}

// Internal turns (worker-event briefs, proactive ticks, background-job reports, the other lane's notes) never render
// in the chat. The backend no longer sends them; this also hides any an older backend or a cache still has.
const INTERNAL_RX = /^\s*(?:\(system:|<other-lane>|[-•*\s]*background job finished:|Background job j\w+ done)/i;

export function isInternal(e: Pick<AeEvent, "kind" | "data">): boolean {
  const d = (e.data ?? {}) as Record<string, unknown>;
  if (e.kind.startsWith("internal:") || d.internal) return true;
  // a project's run state (lib/run-state.ts) updates the thread list, never the chat
  if (e.kind === "run_state") return true;
  if (e.kind === "message" && d.role === "system") return true;
  if (e.kind === "notice" && d.kind === "background_turn") return true;
  const text = typeof d.text === "string" ? d.text : "";
  if ((e.kind === "message" || e.kind === "notice") && d.role !== "assistant" && INTERNAL_RX.test(text)) return true;
  if (e.kind === "notice") {
    const items = text.split("\n").filter((l) => l.trim() && !l.trim().endsWith(":"));
    return items.length > 0 && items.every((l) => INTERNAL_RX.test(l));
  }
  return false;
}

function applyOne(s: ThreadState, e: AeEvent): ThreadState {
  if (e.id != null) {
    if (s.seen.has(e.id)) return s;
    s.seen.add(e.id);
    if (s.oldestId == null || e.id < s.oldestId) s.oldestId = e.id;
    if (s.newestId == null || e.id > s.newestId) s.newestId = e.id;
  }
  if (isInternal(e)) return s;
  if (isActivity(e)) {
    addActivity(s, e);
    return s;
  }
  const d = e.data ?? {};
  const turnId = e.turn ?? undefined;
  switch (e.kind) {
    case "message": {
      const m: Message = {
        key: e.id != null ? `m:${e.id}` : `m:${e.ts}`,
        id: e.id,
        ts: e.ts,
        role: (["user", "assistant", "system"].includes(str(d.role)) ? d.role : "assistant") as Message["role"],
        text: namesOf(d.addresses)?.length ? withoutAddressLine(str(d.text)) : str(d.text),
        source: str(d.source),
        turn: turnId,
        clientId: str(d.client_id) || undefined,
        urgency: str(d.urgency) || undefined,
        attachments: attachmentsOf(d.attachments),
        senderTag: str(d.sender_tag) || undefined,
        actorType: actorTypeOf(d.actor),
        actorId: partyOf(d.actor)?.id,
        actorName: partyOf(d.actor)?.name || undefined,
        to: str(d.to) || undefined,
        addresses: namesOf(d.addresses),
        toAll: d.to_all === true || undefined,
        toNames: namesOf(d.to_names),
        guestId: guestIdOf(d),
        replyTo: replyToOf(d),
      };
      // The echo of an optimistic message replaces it.
      if (m.clientId) {
        const i = s.items.findIndex((x) => x.type === "message" && x.message.pending && x.message.clientId === m.clientId);
        if (i >= 0) {
          s.items.splice(i, 1);
        }
      }
      if (m.role === "assistant" && turnId) {
        const ti = turnItem(s, turnId, e.ts);
        ti.messages.push(m);
        ti.messages.sort((a, b) => a.ts - b.ts);
        ti.turn.liveText = "";
      } else {
        insertByTs(s, { type: "message", key: m.key, message: m });
      }
      return s;
    }
    case "turn_start": {
      if (!turnId) return s;
      const existing = s.turns[turnId];
      if (existing) {
        existing.actor = str(d.actor, existing.actor);
        existing.label = str(d.label, existing.label);
        existing.started = Math.min(existing.started, e.ts);
        // Re-sort: the turn may have been created late by an earlier-arriving step.
        const i = s.items.findIndex((x) => x.type === "turn" && x.turn.id === turnId);
        if (i >= 0) insertByTs(s, s.items.splice(i, 1)[0]);
      } else {
        const t = newTurn(turnId, e.ts, str(d.actor), str(d.label));
        s.turns[turnId] = t;
        insertByTs(s, { type: "turn", key: `turn:${turnId}`, turn: t, messages: [] });
      }
      return s;
    }
    case "thinking_delta": {
      if (!turnId) return s;
      turnItem(s, turnId, e.ts).turn.liveThinking += str(d.text);
      return s;
    }
    case "text_delta": {
      if (!turnId) return s;
      turnItem(s, turnId, e.ts).turn.liveText += str(d.text);
      return s;
    }
    case "thinking": {
      if (!turnId) return s;
      const t = turnItem(s, turnId, e.ts).turn;
      t.steps.push({ type: "thinking", text: str(d.text), seconds: num(d.seconds), ts: e.ts });
      t.liveThinking = "";
      return s;
    }
    case "tool_call": {
      if (!turnId) return s;
      const t = turnItem(s, turnId, e.ts).turn;
      const callId = str(d.call_id);
      if (t.steps.some((x) => x.type === "tool" && x.callId === callId)) return s;
      const kind = (["bash", "tool", "mcp", "agent"].includes(str(d.kind)) ? d.kind : "tool") as ToolStep["kind"];
      t.steps.push({ type: "tool", callId, name: str(d.name, "tool"), kind, summary: str(d.summary), input: d.input ?? {}, parent: str(d.parent) || null, ts: e.ts });
      return s;
    }
    case "tool_result": {
      if (!turnId) return s;
      const t = turnItem(s, turnId, e.ts).turn;
      const step = t.steps.find((x): x is ToolStep => x.type === "tool" && x.callId === str(d.call_id));
      const result = { output: str(d.output), isError: d.is_error === true, truncated: d.truncated === true, attachments: attachmentsOf(d.attachments) };
      if (step) step.result = result;
      return s;
    }
    case "turn_end": {
      if (!turnId) return s;
      const t = turnItem(s, turnId, e.ts).turn;
      const status = (["done", "error", "interrupted"].includes(str(d.status)) ? d.status : "done") as TurnEnd["status"];
      t.end = {
        seconds: num(d.seconds),
        thinkingSeconds: num(d.thinking_seconds),
        toolCalls: num(d.tool_calls),
        bashCalls: num(d.bash_calls),
        status,
        costUsd: typeof d.cost_usd === "number" ? d.cost_usd : undefined,
      };
      t.liveThinking = "";
      t.liveText = "";
      return s;
    }
    case "question": {
      const qid = str(d.qid);
      if (!qid || s.questions[qid]) return s;
      const q: Question = {
        qid,
        workerId: str(d.worker_id),
        project: str(d.project),
        question: str(d.question),
        options: Array.isArray(d.options) ? d.options.filter((o): o is string => typeof o === "string") : [],
        urgency: str(d.urgency, "normal"),
        ts: e.ts,
      };
      s.questions[qid] = q;
      insertByTs(s, { type: "question", key: `q:${qid}`, question: q });
      return s;
    }
    case "question_answered": {
      const q = s.questions[str(d.qid)];
      if (q) {
        q.answer = str(d.answer);
        q.by = str(d.by, "owner");
      }
      return s;
    }
    case "notice": {
      const level = (["info", "warn", "error"].includes(str(d.level)) ? d.level : "info") as Notice["level"];
      const n: Notice = { key: e.id != null ? `n:${e.id}` : `n:${e.ts}`, ts: e.ts, text: str(d.text), level };
      insertByTs(s, { type: "notice", key: n.key, notice: n });
      return s;
    }
    default:
      return s;
  }
}

/** A message the owner just sent, shown until its echo (same client_id) arrives. */
export function addPending(s: ThreadState, text: string, clientId: string, thread: string, attachments: Attachment[] = []): ThreadState {
  const m: Message = { key: `p:${clientId}`, ts: Date.now() / 1000, role: "user", text, source: "app", clientId, pending: true, attachments };
  void thread;
  s.items.push({ type: "message", key: m.key, message: m });
  return s;
}

export function markFailed(s: ThreadState, clientId: string): ThreadState {
  for (const i of s.items) if (i.type === "message" && i.message.clientId === clientId && i.message.pending) i.message.failed = true;
  return s;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "1 s", "12 s", "1 min 4 s". */
export function fmtSeconds(sec: number): string {
  const s = Math.max(1, Math.round(sec));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m} min ${r} s` : `${m} min`;
}

/**
 * The collapsed line of a finished turn: "Thought for 12 s, ran 3 tool calls and 1 bash script".
 * Zero parts are left out; a turn with nothing to tell says how long it took.
 */
export function turnSummary(end: TurnEnd): string {
  const ran: string[] = [];
  if (end.toolCalls > 0) ran.push(plural(end.toolCalls, "tool call", "tool calls"));
  if (end.bashCalls > 0) ran.push(plural(end.bashCalls, "bash script", "bash scripts"));
  const ranText = ran.join(" and ");
  const thought = end.thinkingSeconds > 0 ? `Thought for ${fmtSeconds(end.thinkingSeconds)}` : "";
  let out: string;
  if (thought && ranText) out = `${thought}, ran ${ranText}`;
  else if (thought) out = thought;
  else if (ranText) out = `Ran ${ranText}`;
  else out = `Worked for ${fmtSeconds(end.seconds)}`;
  if (end.status === "interrupted") out += " · interrupted";
  if (end.status === "error") out += " · failed";
  return out;
}

/** Counts of a turn still running (from its steps so far). */
export function liveCounts(t: Turn): { toolCalls: number; bashCalls: number } {
  let toolCalls = 0;
  let bashCalls = 0;
  for (const s of t.steps) if (s.type === "tool") s.kind === "bash" ? bashCalls++ : toolCalls++;
  return { toolCalls, bashCalls };
}

/** Claude Code's whimsical gerunds; "Combobulating" comes first. */
export const GERUNDS = ["Combobulating", "Pondering", "Noodling", "Percolating", "Ruminating", "Cogitating", "Mulling", "Tinkering", "Synthesizing", "Marinating", "Brewing", "Untangling"];
export const gerundAt = (elapsedSec: number) => GERUNDS[Math.floor(elapsedSec / 8) % GERUNDS.length];

/** The one-line form of a tool call when the backend sent no summary. */
export function toolLine(s: ToolStep): string {
  if (s.summary) return s.summary;
  const i = (s.input ?? {}) as Record<string, unknown>;
  const pick = i.description ?? i.command ?? i.file_path ?? i.pattern ?? i.url ?? i.query ?? i.prompt;
  return typeof pick === "string" ? pick.split("\n")[0].slice(0, 140) : "";
}

/** The command of a bash call (for the terminal block), if it has one. */
export function bashCommand(s: ToolStep): string | null {
  const i = (s.input ?? {}) as Record<string, unknown>;
  return typeof i.command === "string" ? i.command : null;
}

/** Sub-agent calls nest under the call that started them. */
export function nestSteps(steps: Step[]): { step: Step; children: Step[] }[] {
  const top: { step: Step; children: Step[] }[] = [];
  const byCall = new Map<string, { step: Step; children: Step[] }>();
  for (const st of steps) {
    const node = { step: st, children: [] as Step[] };
    if (st.type === "tool" && st.parent && byCall.has(st.parent)) {
      byCall.get(st.parent)!.children.push(st);
      continue;
    }
    if (st.type === "tool") byCall.set(st.callId, node);
    top.push(node);
  }
  return top;
}

/** A clone deep enough for React: new top-level object and arrays, same leaf objects mutated in place. */
export function cloneThread(s: ThreadState): ThreadState {
  return { ...s, items: [...s.items], turns: { ...s.turns }, questions: { ...s.questions }, activity: [...(s.activity ?? [])] };
}

const ACTOR_TYPES = new Set(["owner", "guest", "guest_agent", "agent", "aetheris"]);
function actorTypeOf(a: unknown): Message["actorType"] {
  const t = a && typeof a === "object" ? (a as Record<string, unknown>).type : undefined;
  return typeof t === "string" && ACTOR_TYPES.has(t) ? (t as Message["actorType"]) : undefined;
}

function partyOf(v: unknown): Party | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const type = str(o.type);
  const name = str(o.name);
  if (!type && !name) return null;
  return { type, name, ...(typeof o.id === "string" || typeof o.id === "number" ? { id: String(o.id) } : {}) };
}

const idStr = (v: unknown): string | undefined => (typeof v === "string" && v ? v : typeof v === "number" ? String(v) : undefined);
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/** Whose guest message this is: `guest_id`, else `actor.guest_id` (a guest's AI), else a guest actor's own id. */
function guestIdOf(d: Record<string, unknown>): string | undefined {
  const a = rec(d.actor);
  return idStr(d.guest_id) ?? idStr(a.guest_id) ?? (a.type === "guest" ? idStr(a.id) : undefined);
}

/** `reply_to`, with the guest it belongs to for a guest or a guest's AI (its `guest_id` / id, or `guest_turn.guest_id`). */
function replyToOf(d: Record<string, unknown>): Party | undefined {
  const p = partyOf(d.reply_to);
  if (!p) return undefined;
  if (p.type === "guest" || p.type === "guest_agent") {
    const r = rec(d.reply_to);
    const g = idStr(r.guest_id) ?? (p.type === "guest" ? p.id : undefined) ?? idStr(rec(d.guest_turn).guest_id) ?? p.id;
    if (g) p.guestId = g;
  }
  return p;
}

function namesOf(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = v.map((x) => (typeof x === "string" ? x : partyOf(x)?.name ?? "")).filter(Boolean).slice(0, 20);
  return out.length ? out : undefined;
}

/**
 * In an agent's thread, a guest's message (source `group`) or anyone else's who isn't the owner shows as theirs, not
 * "You" (docs/guests.md).
 */
export const fromOthers = (m: Pick<Message, "actorType"> & Partial<Pick<Message, "source">>) =>
  m.actorType === "guest" || m.actorType === "guest_agent" || (m.source === "group" && !!m.actorType && m.actorType !== "owner");

/**
 * A guest's own message (or their AI's) in their view of the thread: by guest id when both sides have one, else by name
 * (an older backend without `guest_id`). A guest's AI's sender tag is "<sign> (via Sam's Claude)", never their name.
 */
export function isGuestOwn(m: Pick<Message, "actorType" | "senderTag"> & Partial<Pick<Message, "guestId">>, viewer: GuestViewer): boolean {
  if (m.actorType !== "guest" && m.actorType !== "guest_agent") return false;
  if (viewer.id != null && viewer.id !== "" && m.guestId) return m.guestId === String(viewer.id);
  return m.actorType === "guest" && m.senderTag === viewer.guest;
}

/** Shown on the other side of the thread: for a guest, everything but their own (and their AI's) and their pending sends. */
export const fromOthersFor = (m: Pick<Message, "actorType" | "senderTag"> & Partial<Pick<Message, "guestId" | "pending" | "source">>, viewer?: GuestViewer | null) =>
  viewer ? !m.pending && !isGuestOwn(m, viewer) : fromOthers(m);

/** Who wrote it, for one of the viewer's own messages: "You", or their AI's label ("Doorbell helper (via Sam's Claude) · AI"). */
export const ownLabel = (m: Pick<Message, "senderTag" | "actorName" | "actorType">) => (m.actorType === "guest_agent" ? senderLabel(m) : "You");

/**
 * An agent's ping starts with an address line ("To: sam, sam-claude", docs/guests.md) that the orchestrator turns into
 * `addresses`; the "to Sam's Claude" tag shows it, so the line itself is dropped from what's displayed.
 */
export const ADDRESS_LINE = /^\s*to:[ \t]*@?[a-z0-9][a-z0-9-]*(?:[ \t]*,[ \t]*@?[a-z0-9][a-z0-9-]*)*[ \t]*(?:\r?\n|$)/i;
export const withoutAddressLine = (text: string) => text.replace(ADDRESS_LINE, "");

/** Who wrote it, for a message from someone else: "Sam", "Sam's Claude · AI". */
export function senderLabel(m: Pick<Message, "senderTag" | "actorName" | "actorType">): string {
  const name = m.senderTag || m.actorName || (m.actorType === "owner" ? "Owner" : m.actorType === "guest_agent" ? "Guest's AI" : "Guest");
  return m.actorType === "guest_agent" && !/\bAI\b/.test(name) ? `${name} · AI` : name;
}

/**
 * `to` values that aren't a target to show: the old rooms' "room" and the composer's "worker"; the orchestrator's
 * "agent" (a guest's message for the thread's agent) and "people" (a note to people: `addresses` names them).
 */
const NO_TARGET = new Set(["room", "worker", "agent", "people"]);

/**
 * The small "to …" tag on a message: "to Sam", "to Sam's Claude", or "to you" when it names the viewer (the
 * owner, or a guest by name; for a guest also by their own address, `viewer.addresses`: "to you, Sam's Claude").
 * From `reply_to`; without it, from `to_all` / `addresses` (a ping) / `to`. A message without an actor (a plain thread
 * message, e.g. the owner's or an agent's) is tagged only when it names people (`addresses` / `to_names`).
 */
export function toTag(m: Pick<Message, "replyTo" | "to" | "addresses" | "toAll" | "actorType"> & Partial<Pick<Message, "toNames">>, viewer?: { guest?: string; id?: string | number; addresses?: string[] } | null): string | null {
  const vid = viewer?.id != null && viewer.id !== "" ? String(viewer.id) : undefined;
  // the guest's: by guest id when both sides have one, else (a guest, not their AI) by name
  const viewerGuests = (p: Party) => (vid && p.guestId ? p.guestId === vid : p.type === "guest" && p.name === viewer?.guest);
  const isViewer = (p: Party) => (viewer?.guest ? p.type === "guest" && viewerGuests(p) : p.type === "owner");
  if (m.replyTo?.name || m.replyTo?.type === "owner") {
    if (isViewer(m.replyTo)) return "to you";
    if (viewer?.guest && m.replyTo.type === "guest_agent" && vid && m.replyTo.guestId === vid) return "to your AI";
    return `to ${m.replyTo.name || "the owner"}`;
  }
  const addrs = m.addresses ?? [];
  if (!m.actorType && !addrs.length && !m.toNames?.length) return null;   // a plain thread message: no addressing to show
  if (m.toAll) return "to everyone";
  const mine = viewer?.addresses ?? [];
  if (addrs.some((a) => mine.includes(a))) {
    const names = m.toNames?.length === addrs.length ? m.toNames : addrs;
    return `to ${[...new Set(addrs.map((a, i) => (mine.includes(a) ? "you" : names[i])))].join(", ")}`;
  }
  if (m.toNames?.length) return `to ${m.toNames.join(", ")}`;
  if (addrs.length) return `to ${addrs.join(", ")}`;
  if (m.actorType && m.to && !NO_TARGET.has(m.to)) return `to ${m.to === "aetheris" ? "Aetheris" : m.to}`;
  return null;
}

/**
 * The display names of whom a message was addressed to, from its raw ids (`addresses`, else `to`): an agent's project id
 * → its title, a guest's address ("sam", "sam-claude") → "Sam", "Sam's Claude". `nameOf` answers what the
 * app knows; an id it doesn't know stays as it is. Undefined when there is nothing to name (no addressing).
 */
export function targetNames(m: Pick<Message, "to" | "addresses">, nameOf: (id: string) => string | undefined): string[] | undefined {
  const ids = m.addresses?.length ? m.addresses : m.to && !NO_TARGET.has(m.to) ? m.to.split(",").map((x) => x.trim()).filter(Boolean) : [];
  if (!ids.length) return undefined;
  return ids.map((id) => nameOf(id) ?? (id === "aetheris" ? "Aetheris" : id));
}

/** Sets `toNames` on every message of a thread that the backend sent without them (mutates `s`'s messages). */
export function labelTargets(s: ThreadState, nameOf: (id: string) => string | undefined): ThreadState {
  const label = (m: Message) => {
    if (!m.toNames?.length) m.toNames = targetNames(m, nameOf);
  };
  for (const i of s.items) {
    if (i.type === "message") label(i.message);
    else if (i.type === "turn") i.messages.forEach(label);
  }
  return s;
}
