// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
//
// A stand-in for the Aetheris backend's app API (docs/protocol.md), for developing and testing
// the web and Android clients without a real brain. It answers every message with a scripted
// turn: streamed thinking, a few tool calls (one bash), streamed text, then the reply.
// Worker states: lapboard waits on background jobs (state "background"), infra is "running" with no
// open turn in the replay (its turn began before the replay window), and a worker whose turn just
// ended stays "background" for 3 minutes of recent activity before it reads "idle".
// Receipts demo (docs/protocol.md, "Client behaviour: receipts"): a message containing "#silent" is
// echoed but never answered (no turn), "#stall" starts a turn with one tool call and result and then
// goes quiet forever, "#noreply" runs a turn that ends without a reply, "#lost" one whose tool result never came. "#long" runs a slow turn
// with every kind of step (Grep, Read with an image, Edit, a sub-agent with nested calls, a long
// and a failing Bash). `interrupt` ends a running scripted turn with status "interrupted".
//
//   MOCK_PORT=8787 AETHERIS_APP_TOKEN=dev-token node scripts/mock-backend.mjs
// MOCK_CONTROL_PORT=<port> also runs a stand-in for the control service (aetheris/control_service.py: Stop Aetheris
// and Stop all agents that work while the brain is wedged) on that port; point the web at it with
// AETHERIS_CONTROL_URL. MOCK_WEDGED=1 makes its Stop take the forced path (the brain "didn't answer": processes
// killed, hold set, brain restarted), with the honest text the real one sends.
import { readFileSync } from "node:fs";
import http from "node:http";

const PORT = Number(process.env.MOCK_PORT || 8787);
const TOKEN = process.env.AETHERIS_APP_TOKEN || "dev-token";
const FAST = process.env.MOCK_FAST === "1";
const sleep = (ms) => new Promise((r) => setTimeout(r, FAST ? Math.min(ms, 5) : ms));

let nextId = 1;
/** Running scripted turns by thread, so `interrupt` can end them. */
const live = {};
class Interrupted extends Error {}
/** A sleep inside a turn: throws once the owner interrupted it. */
async function tick(thread, turn, ms) {
  await sleep(ms);
  if (live[thread]?.turn === turn && live[thread].stop) throw new Interrupted();
}
const events = [];
const subs = new Set();
const now = () => Date.now() / 1000;
const rid = (p) => p + Math.random().toString(16).slice(2, 6);

const threads = {
  main: { id: "main", kind: "main", title: "Aetheris", worker: null, paused: false },
  "project:lapboard": { id: "project:lapboard", kind: "project", title: "lapboard", project: "lapboard", cwd: "~/Projects/lapboard", worker: { id: "w1a2b", kind: "builder", state: "background", turns: 12, steps: 340, activity: "Waiting on cargo test, gh run watch", task: "Navigate review fixes", background: { jobs: 2, waiting_on: ["cargo test", "gh run watch"] }, last_activity: now() - 40 }, paused: false },
  "project:aetheris-app": { id: "project:aetheris-app", kind: "project", title: "aetheris-app", project: "aetheris-app", cwd: "~/Projects/aetheris-app", worker: { id: "w7c3d", kind: "builder", state: "running", turns: 3, steps: 88, activity: "", task: "Build the Aetheris app" }, paused: false },
  "project:infra": { id: "project:infra", kind: "project", title: "infra", project: "infra", cwd: "~/Projects/infra", worker: { id: "w4b5c", kind: "builder", state: "running", turns: 7, steps: 212, activity: "14 steps this turn, last activity 0 min ago: `Bash` cargo build --release", task: "Build VM image", background: { jobs: 0, waiting_on: [] }, last_activity: now() }, paused: false },
  "project:route-planner": { id: "project:route-planner", kind: "project", title: "route-planner", project: "route-planner", cwd: "~/Projects/route-planner", worker: { id: "w9e01", kind: "planner", state: "suspended", turns: 4, steps: 52, activity: "", task: "Plan the route planner" }, paused: true },
};
// MOCK_EXTRA_PROJECTS=N adds N idle projects (proj-01 …), for a sidebar long enough to scroll (e2e/rail-scroll.mjs).
for (let i = 1; i <= Number(process.env.MOCK_EXTRA_PROJECTS || 0); i++) {
  const p = `proj-${String(i).padStart(2, "0")}`;
  threads[`project:${p}`] = { id: `project:${p}`, kind: "project", title: p, project: p, cwd: `~/Projects/${p}`, worker: null, paused: false };
}
const questions = {};
/** Guests' snapshots as the web pushes them (PUT guests/<id>, docs/guests.md): granted agents, full_history, tokens… */
const guests = {};
/** Guests' streams: each response with its filter (an event → the frame to write, or null). */
const guestSubs = new Map();
const lastOf = (thread) => {
  const e = [...events].reverse().find((x) => x.thread === thread && x.kind === "message");
  return e ? { ts: e.ts, preview: String(e.data.text || "").slice(0, 120), event_id: e.id } : null;
};
for (const t of Object.values(threads)) if (t.worker) t.worker = { background: { jobs: 0, waiting_on: [] }, last_activity: null, ...t.worker };
const RECENT = 180; // seconds of recent activity that still count as background

/** A worker as the API reports it: recent activity ages into idle, its activity line follows. */
function workerView(w) {
  if (!w) return null;
  const out = { ...w, background: { ...w.background, waiting_on: [...w.background.waiting_on] } };
  if (w.state === "background" && !w.background.jobs) {
    const age = now() - (w.last_activity ?? 0);
    if (age > RECENT) return { ...out, state: "idle", activity: "" };
    const m = Math.floor(age / 60);
    out.activity = m < 1 ? "Active just now" : `Active ${m} min ago`;
  }
  return out;
}

function setWorker(thread, patch) {
  const t = threads[thread];
  if (!t?.worker) return;
  Object.assign(t.worker, patch);
  const v = workerView(t.worker);
  emit(thread, "worker_state", { worker_id: v.id, project: t.project, state: v.state, activity: v.activity, background: v.background, last_activity: v.last_activity });
}
// Archived (done) projects, as the brain's project_state marks them.
threads["project:multiforge"] = { id: "project:multiforge", kind: "project", title: "multiforge", project: "multiforge", cwd: "~/MultiForge", worker: null, paused: false, state: "done", archived: true };
const attachments = {};
const attach = (buf, mime, name) => {
  const id = "att_" + Math.random().toString(16).slice(2).padEnd(16, "0").slice(0, 16);
  attachments[id] = { buf, meta: { id, name, mime, size: buf.length, width: null, height: null } };
  return attachments[id].meta;
};
const sampleImage = () => {
  try {
    return attach(readFileSync(new URL("../public/icon-512.png", import.meta.url)), "image/png", "screenshot.png");
  } catch {
    return null;
  }
};

/** Open device channels (id → send) and the results devices posted (for checks). */
const deviceConns = new Map();
/** What each connected device may be asked (the hello's actions), for the voice turns' phone requests. */
const deviceActions = new Map();
const deviceResults = [];
/** Transcripts the next `stt` calls answer with (POST /app/v1/mock/say), so a voice test can script what was "said". */
const sttQueue = [];

function emit(thread, kind, data, turn, persist = true) {
  const e = { ts: now(), thread, kind, ...(turn ? { turn } : {}), data };
  if (persist) {
    e.id = nextId++;
    events.push(e);
  }
  const line = (persist ? `id: ${e.id}\n` : "") + `event: ${kind}\ndata: ${JSON.stringify(e)}\n\n`;
  for (const s of subs) s.write(line);
  for (const [s, frame] of guestSubs) {
    const f = frame(e);
    if (f) s.write(f);
  }
  return e;
}

async function streamText(thread, turn, kind, text, block) {
  const words = text.split(/(\s+)/);
  let buf = "";
  for (const w of words) {
    buf += w;
    if (buf.length > 12) {
      emit(thread, kind, { block, text: buf }, turn, false);
      buf = "";
      await sleep(35);
    }
  }
  if (buf) emit(thread, kind, { block, text: buf }, turn, false);
}

async function scriptedTurn(thread, text, actor = "aetheris", long = false) {
  const turn = rid("t");
  const t0 = now();
  live[thread] = { turn, stop: false };
  try {
    await (long ? longBody : scriptedBody)(thread, text, actor, turn, t0);
  } catch (e) {
    if (!(e instanceof Interrupted)) throw e;
    emit(thread, "turn_end", { seconds: Math.round((now() - t0) * 10) / 10, thinking_seconds: 1, tool_calls: 0, bash_calls: 0, status: "interrupted" }, turn);
    const w = threads[thread]?.worker;
    if (w && actor !== "aetheris") setWorker(thread, { state: "idle", activity: "", background: { jobs: 0, waiting_on: [] }, last_activity: now() - RECENT - 1 });
    emit(thread, "threads_changed", {}, undefined, false);
  } finally {
    if (live[thread]?.turn === turn) delete live[thread];
  }
}

async function scriptedBody(thread, text, actor, turn, t0) {
  const w = threads[thread]?.worker;
  emit(thread, "turn_start", { actor: actor === "aetheris" ? "aetheris" : w?.id, label: actor === "aetheris" ? "" : `${w?.kind} ${w?.id}` }, turn);
  if (w && actor !== "aetheris") setWorker(thread, { state: "running", activity: "Turn started", background: { jobs: 0, waiting_on: [] }, last_activity: now() });
  emit(thread, "threads_changed", {}, undefined, false);
  const th = `The owner asked: "${text.slice(0, 80)}". I should check what's actually running before answering, rather than relying on memory. Let me look at the worker states and the git log of the repo, then summarize in two or three sentences.`;
  const ts = now();
  await streamText(thread, turn, "thinking_delta", th, 0);
  emit(thread, "thinking", { block: 0, text: th, seconds: Math.round((now() - ts) * 10) / 10 }, turn);
  emit(thread, "message", { role: "assistant", text: "On it: checking the workers and the repo.", source: actor === "aetheris" ? "aetheris" : "worker" }, turn);
  const calls = [
    { name: "workers", kind: "tool", input: { action: "list" }, summary: "workers list", out: "w1a2b [builder] lapboard — idle, 12 turns\nw7c3d [builder] aetheris-app — running, 3 turns, 88 steps" },
    { name: "Bash", kind: "bash", input: { command: "cd ~/Projects/lapboard && git log --oneline -5", description: "Last five commits" }, summary: "Last five commits", out: "3141a2e Vendored brand re-synced\nff41fad Icons: Lapboard's mark in its accent\n17a461a Restyle: after set\n1dff9b6 Vendored brand re-synced\n1786130 View-as: links scanners can't spend" },
    { name: "Read", kind: "tool", input: { file_path: "~/Projects/lapboard/README.md" }, summary: "~/Projects/lapboard/README.md", out: "# LAPBOARD\n\nA self-hosted logbook for TrackAddict drives…" },
  ];
  let bash = 0;
  let tools = 0;
  for (const c of calls) {
    const id = rid("toolu_");
    emit(thread, "tool_call", { call_id: id, name: c.name, input: c.input, kind: c.kind, summary: c.summary, parent: null }, turn);
    await tick(thread, turn, 700);
    emit(thread, "tool_result", { call_id: id, output: c.out, is_error: false, truncated: false }, turn);
    c.kind === "bash" ? bash++ : tools++;
  }
  const withImage = /image|screenshot|picture/i.test(text);
  const reply = `Here's where things stand:\n\n- **lapboard** — idle after 12 turns; last commit \`3141a2e\` re-synced the brand.\n- **aetheris-app** — the builder is running (88 steps so far).\n\n\`\`\`sh\ngit log --oneline -1\n3141a2e Vendored brand re-synced\n\`\`\`\n\nWant me to start anything else?`;
  await streamText(thread, turn, "text_delta", reply, 1);
  await tick(thread, turn, 0);
  emit(thread, "message", { role: "assistant", text: reply, source: actor === "aetheris" ? "aetheris" : "worker" }, turn);
  if (withImage) {
    const img = sampleImage();
    if (img) emit(thread, "message", { role: "assistant", text: "Here's the screenshot you asked about.", source: actor === "aetheris" ? "aetheris" : "worker", attachments: [img] }, turn);
  }
  const secs = now() - t0;
  emit(thread, "turn_end", { seconds: Math.round(secs * 10) / 10, thinking_seconds: Math.max(1, Math.round((now() - ts) / 3)), tool_calls: tools, bash_calls: bash, status: "done" }, turn);
  if (w && actor !== "aetheris") setWorker(thread, { state: "background", activity: "", background: { jobs: 0, waiting_on: [] }, last_activity: now() });
  emit(thread, "threads_changed", {}, undefined, false);
}

/** A WAV of a quiet tone, [secs] long (the mock's "voice"). */
function toneWav(secs) {
  const rate = 16000, n = Math.round(rate * secs), buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVE", 8); buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(3000 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + i * 2);
  return buf;
}

/** Ask the phone something over its device channel and wait for its answer (docs/protocol.md, "Device channel"). */
async function askPhone(action, args, reason) {
  const entry = [...deviceActions.entries()].find(([, acts]) => acts.includes(action));
  if (!entry) return { status: "error", error: `no device with ${action}` };
  const r = rid("dr_");
  deviceConns.get(entry[0])("request", { rid: r, action, args, reason, timeout: 90, ts: now() });
  for (let i = 0; i < 900; i++) {
    const hit = deviceResults.find((x) => x.rid === r);
    if (hit) return hit;
    await sleep(100);
  }
  return { status: "error", error: "timeout" };
}

/**
 * A voice-assistant turn in main (docs/PLAN-ASSISTANT.md): short spoken-style replies; "timer" sets a phone timer,
 * "call" asks the phone to call (it confirms by voice), "open" hands off to the app, "bye" ends the conversation.
 */
async function voiceTurn(text) {
  const turn = rid("t");
  const t0 = now();
  emit("main", "turn_start", { actor: "aetheris", label: "" }, turn);
  let reply = "It's mild and dry today, about twelve degrees. Anything else?";
  // Tool rounds, as the real brain's turns stream them (the sheet's "what Aetheris is doing" line follows these).
  const tool = async (name, kind, input, ms, out) => {
    const id = rid("toolu_");
    emit("main", "tool_call", { call_id: id, name, input, kind, summary: name, parent: null }, turn);
    await sleep(ms);
    emit("main", "tool_result", { call_id: id, output: out, is_error: false, truncated: false }, turn);
  };
  if (/server|uptime|check/i.test(text)) {
    await streamText("main", turn, "thinking_delta", "Let me check the server.", 0);
    await tool("mcp__aetheris__run_shell", "bash", { command: "uptime" }, 1500, "up 3 days");
    await tool("mcp__aetheris__ssh", "bash", { host: "web", command: "docker ps" }, 2500, "web up");
    await tool("WebSearch", "tool", { query: "status" }, 1500, "ok");
    reply = "Everything is up. The web server has been running for three days.";
  } else if (/slow|stall/i.test(text)) {
    await sleep(12000);        // nothing at all for 12 s: the sheet says it's still working
    reply = "Sorry, that took a while. Here I am.";
  } else if (/timer/i.test(text)) {
    const r = await askPhone("phone", { action: "timer", seconds: 600, label: "tea" }, "Set the tea timer");
    reply = r.status === "approved" ? "Done. Your tea timer is set for ten minutes." : `I couldn't set it: ${r.error || r.status}.`;
  } else if (/\bcall\b/i.test(text)) {
    const r = await askPhone("phone", { action: "call", number: "+15551234567", contact: "Sam" }, "Call Sam");
    reply = r.status === "approved" ? "Calling Sam now." : r.status === "denied" ? "Okay, I won't call." : `I couldn't call: ${r.error}.`;
  } else if (/\bopen\b/i.test(text)) {
    await askPhone("voice", { action: "open_thread", thread: "main" }, "Show the details");
    reply = "I'll open it in the app.";
  } else if (/\bbye\b|\bend\b/i.test(text)) {
    await askPhone("voice", { action: "end" }, "Done talking");
    reply = "Bye for now.";
  }
  await sleep(400);
  await streamText("main", turn, "text_delta", reply, 0);
  emit("main", "message", { role: "assistant", text: reply, source: "aetheris" }, turn);
  emit("main", "turn_end", { seconds: Math.round((now() - t0) * 10) / 10, thinking_seconds: 0, tool_calls: 0, bash_calls: 0, status: "done" }, turn);
}

/** "#long": a slow turn with every kind of step, the way Claude Code works through a task. */
async function longBody(thread, text, actor, turn, t0) {
  const w = threads[thread]?.worker;
  const src = actor === "aetheris" ? "aetheris" : "worker";
  emit(thread, "turn_start", { actor: actor === "aetheris" ? "aetheris" : w?.id, label: actor === "aetheris" ? "" : `${w?.kind} ${w?.id}` }, turn);
  if (w && actor !== "aetheris") setWorker(thread, { state: "running", activity: "Turn started", background: { jobs: 0, waiting_on: [] }, last_activity: now() });
  emit(thread, "threads_changed", {}, undefined, false);
  const th = "The receipts line overlaps the composer on narrow screens. I'll find where it's laid out, check the CSS, fix the flex wrap and run the tests.";
  await streamText(thread, turn, "thinking_delta", th, 0);
  emit(thread, "thinking", { block: 0, text: th, seconds: 2.4 }, turn);
  emit(thread, "message", { role: "assistant", text: "I'll find where the receipt line is laid out first.", source: src }, turn);
  let tools = 0;
  let bash = 0;
  const call = async (c, ms = 1400, parent = null) => {
    const id = rid("toolu_");
    emit(thread, "tool_call", { call_id: id, name: c.name, input: c.input, kind: c.kind ?? "tool", summary: c.summary ?? "", parent }, turn);
    if (c.kind === "bash") bash++;
    else tools++;
    if (w && actor !== "aetheris") setWorker(thread, { state: "running", activity: `${tools + bash} steps this turn: \`${c.name}\` ${c.summary ?? ""}`, last_activity: now() });
    if (c.children) for (const ch of c.children) await call(ch, 900, id);
    await tick(thread, turn, ms);
    emit(thread, "tool_result", { call_id: id, output: c.out ?? "", is_error: !!c.err, truncated: false, ...(c.attachments ? { attachments: c.attachments } : {}) }, turn);
    return id;
  };
  await call({ name: "Grep", input: { pattern: "receipt", path: "apps/web", output_mode: "content" }, out: Array.from({ length: 12 }, (_, i) => `apps/web/components/chat/ChatApp.tsx:${100 + i * 7}:  receipt${i ? `.${["state", "text", "retry", "resend", "ask", "key"][i % 6]}` : ""}`).join("\n") });
  await call({ name: "Read", input: { file_path: "apps/web/app/globals.css", offset: 400, limit: 40 }, out: Array.from({ length: 40 }, (_, i) => `${400 + i}\t.receipt { display: flex; }`).join("\n") });
  const img = sampleImage();
  await call({ name: "Read", input: { file_path: "/tmp/shots/09-phone-thread.png" }, out: "[image]", attachments: img ? [img] : undefined });
  await call({ name: "Task", kind: "agent", input: { description: "Check the Android receipts", prompt: "Find how Receipts.kt lays out the line and whether it wraps." }, out: "Receipts.kt wraps with FlowRow; no change needed on Android.", children: [
    { name: "Glob", input: { pattern: "apps/android/**/Receipts*.kt" }, out: "apps/android/shared/src/main/kotlin/core/Receipts.kt" },
    { name: "Read", input: { file_path: "apps/android/shared/src/main/kotlin/core/Receipts.kt" }, out: "package core\n\nobject Receipts {\n  // …\n}" },
    { name: "Bash", kind: "bash", input: { command: "grep -n FlowRow -r apps/android | head", description: "Look for FlowRow" }, out: "apps/android/app/src/main/kotlin/ui/Receipt.kt:41:    FlowRow(" },
  ] }, 1200);
  await call({ name: "Edit", input: { file_path: "apps/web/app/globals.css", old_string: ".receipt { display: flex; justify-content: flex-end; gap: 6px; }", new_string: ".receipt { display: flex; flex-wrap: wrap; justify-content: flex-end;\n  gap: 6px; }" }, out: "The file apps/web/app/globals.css has been updated." });
  await call({ name: "Bash", kind: "bash", input: { command: "pnpm -C apps/web test", description: "Run the web tests" }, summary: "Run the web tests", out: [" RUN  v5.1.2 /home/ari/Projects/aetheris-app/apps/web", "", ...["auth", "backend", "push", "receipts", "timeline", "worker-status", "desktop"].map((f, i) => ` ✓ test/${f}.test.ts (${4 + i * 3} tests) ${12 + i * 5}ms`), "", " Test Files  7 passed (7)", "      Tests  96 passed (96)", "   Duration  1.42s"].join("\n") }, 3500);
  await call({ name: "Bash", kind: "bash", input: { command: "pnpm -C apps/web lint", description: "Lint" }, summary: "Lint", out: "ERR_PNPM_NO_SCRIPT  Missing script: lint", err: true }, 900);
  const reply = "Fixed: the receipt line now wraps instead of running under the composer.\n\n- `globals.css`: `.receipt` gets `flex-wrap: wrap`\n- Android already wraps (FlowRow), no change there\n\nTests pass (96). There is no `lint` script in this package, so I skipped it.";
  await streamText(thread, turn, "text_delta", reply, 1);
  await tick(thread, turn, 0);
  emit(thread, "message", { role: "assistant", text: reply, source: src }, turn);
  emit(thread, "turn_end", { seconds: Math.round((now() - t0) * 10) / 10, thinking_seconds: 2, tool_calls: tools, bash_calls: bash, status: "done", cost_usd: 0.42 }, turn);
  if (w && actor !== "aetheris") setWorker(thread, { state: "background", activity: "", background: { jobs: 0, waiting_on: [] }, last_activity: now() });
  emit(thread, "threads_changed", {}, undefined, false);
}

/** A turn that never replies: one tool call and its result, then nothing (stall) or a bare turn_end. */
async function quietTurn(thread, actor, end, lost = false) {
  const turn = rid("t");
  const w = threads[thread]?.worker;
  const mine = actor === "aetheris" ? null : w;
  emit(thread, "turn_start", { actor: mine ? mine.id : "aetheris", label: mine ? `${mine.kind} ${mine.id}` : "" }, turn);
  if (mine) setWorker(thread, { state: "running", activity: "Turn started", last_activity: now() });
  emit(thread, "threads_changed", {}, undefined, false);
  await sleep(600);
  const id = rid("toolu_");
  emit(thread, "tool_call", { call_id: id, name: "workers", kind: "tool", input: { action: "list" }, summary: "workers list", parent: null }, turn);
  await sleep(500);
  // "#lost": the call's result never arrives, then the turn ends anyway (seen live after a failover).
  if (!lost) emit(thread, "tool_result", { call_id: id, output: "w1a2b [builder] lapboard — idle", is_error: false, truncated: false }, turn);
  if (!end) return;
  await sleep(400);
  emit(thread, "turn_end", { seconds: 1.5, thinking_seconds: 0, tool_calls: 1, bash_calls: 0, status: "done" }, turn);
  if (mine) setWorker(thread, { state: "idle", activity: "", last_activity: now() - RECENT - 1 });
  emit(thread, "threads_changed", {}, undefined, false);
}

// Some history so a fresh client has something to show.
(async () => {
  emit("main", "message", { role: "user", text: "What's running right now?", source: "discord" });
  await scriptedTurn("main", "What's running right now?");
  emit("main", "message", { role: "system", source: "events", text: "(system: worker events, not a message from Ari. They are NOT watching this turn.) You just checked on the workers and found the following. Reply in your own words.\n\n- the lapboard thread's agent sent a MILESTONE: v0.9.2 is out on GitHub and in the Play closed test.\n- aetheris-app is waiting on a CI run." });
  // A host event re-sent unchanged (as during a failover): the app folds the repeats into one "×3" line.
  for (let i = 0; i < 3; i++) emit("main", "message", { role: "system", source: "events", text: "(system: worker events, not a message from Ari.) Host events:\n\n- AriPC is back, but copying the standby's work back to it failed, so the workers stay on the standby." });
  emit("project:aetheris-app", "message", { role: "user", text: "Build the web app first, then Android.", source: "app" });
  await scriptedTurn("project:aetheris-app", "Build the web app first", "worker");
  const qid = "q" + Math.random().toString(16).slice(2, 8);
  questions[qid] = { qid, worker_id: "w7c3d", project: "aetheris-app", question: "Should the Android app use the same package-name style as Lapboard (dev.nullsect0r.aetheris)?", options: ["Yes, dev.nullsect0r.aetheris", "Use com.aricummings.aetheris"], urgency: "normal" };
  emit("project:aetheris-app", "question", questions[qid]);
  emit("main", "question", questions[qid]);
  emit("project:lapboard", "notice", { text: "Pushed v0.18.1; watching CI and running the full test suite.", level: "info" });
  // infra: an earlier finished turn, then the current one, whose turn_start is older than any
  // client's replay: clients see "running" with no open turn.
  // A long history: the plan below is older than the newest 200 events, so only GET /search finds it at first.
  emit("project:infra", "message", { role: "assistant", text: "Kernel rollout plan: canary on the build VM first, then the rest after a day.", source: "worker" });
  emit("project:infra", "turn_start", { actor: "w9e8f", label: "builder w9e8f" }, "t-old");
  for (let i = 0; i < 130; i++) {
    emit("project:infra", "tool_call", { call_id: `old${i}`, name: "Bash", kind: "bash", input: { command: `uptime # ${i}` }, summary: "Bash uptime", parent: null }, "t-old");
    emit("project:infra", "tool_result", { call_id: `old${i}`, output: "up 3 days", is_error: false, truncated: false }, "t-old");
  }
  emit("project:infra", "turn_end", { seconds: 650, thinking_seconds: 0, tool_calls: 130, bash_calls: 130, status: "done" }, "t-old");
  emit("project:infra", "message", { role: "user", text: "Rebuild the VM image with the new kernel.", source: "aetheris" });
  await scriptedTurn("project:infra", "Rebuild the VM image", "worker");
  setWorker("project:infra", { state: "running", activity: "14 steps this turn, last activity 0 min ago: `Bash` cargo build --release", last_activity: now() });
  // lapboard's turn ended a moment ago but its CI watch and test run are still going.
  setWorker("project:lapboard", { state: "background", activity: "Waiting on cargo test, gh run watch", background: { jobs: 2, waiting_on: ["cargo test", "gh run watch"] }, last_activity: now() - 40 });
})();

// The weekly usage governor (docs/protocol.md, "Usage"): on the main thread; POST usage changes it.
const nextSunday7 = () => { const d = new Date(); d.setDate(d.getDate() + ((7 - d.getDay()) % 7 || 7)); d.setHours(7, 0, 0, 0); return d.getTime() / 1000; };
const usage = {
  enabled: true, known: true, level: "yellow", used: 58, budget: 51, day: 4, resets_at: nextSunday7(), source: "claude",
  fable: 31, as_of: Date.now() / 1000, max_running: 3, queued: 1,
  queue: [{ kind: "start", project: "infra", why: "budget yellow: new projects wait", at: Date.now() / 1000 - 600 }],
  priority_projects: [], priority_chosen: false, overrides: {}, line: "usage governor: yellow", error: null,
  non_priority: "run", budget_paused: [], throttle_order: [],
};
const levelOf = (used, budget) => { const r = used / Math.max(budget, 1); return used >= 95 || r > 1.35 ? "red" : r > 1.2 ? "orange" : r > 1.05 ? "yellow" : "green"; };
const CAP = { green: 6, yellow: 3, orange: 2, red: 1 };
function usageChange(b) {
  const a = b?.action;
  if (a === "refresh") usage.as_of = Date.now() / 1000;
  else if (a === "set") { const n = Number(b.percent); if (!(n >= 0 && n <= 100)) return "percent must be 0-100"; usage.used = n; usage.source = "owner"; }
  else if (a === "override") { if (!b.project) return "project required"; usage.overrides[b.project] = Date.now() / 1000 + 3600 * Number(b.hours || 24); }
  else if (a === "clear-override") { if (!b.project) return "project required"; delete usage.overrides[b.project]; }
  else if (a === "clear-queue") { usage.queue = []; usage.queued = 0; }
  else if (a === "priorities") { if (!Array.isArray(b.projects)) return "projects must be a list"; usage.priority_projects = [...new Set(b.projects.map(String))]; usage.priority_chosen = true; }
  else return "action must be refresh, set, override, clear-override, clear-queue or priorities";
  usage.level = levelOf(usage.used, usage.budget);
  usage.max_running = CAP[usage.level];
  usage.non_priority = usage.level === "red" || usage.level === "orange" ? "pause" : "run";
  return null;
}

function threadList() {
  return Object.values(threads).map((t) => {
    const last = [...events].reverse().find((e) => e.thread === t.id && e.kind === "message");
    const pend = Object.values(questions).filter((q) => !q.answer && `project:${q.project}` === t.id).length;
    return { state: t.state ?? (t.paused ? "paused" : "active"), archived: !!t.archived, ...t, worker: workerView(t.worker), pending_questions: pend, last: last ? { ts: last.ts, preview: String(last.data.text).slice(0, 100), event_id: last.id } : null, ...(t.kind === "main" ? { usage } : {}) };
  });
}

/** The owner's controls: the hold and the main inbox (POST control/*). */
const control = { hold: { active: false, since: null, by: "", reason: "", source: "" }, pending: Number(process.env.MOCK_PENDING || 0) };
const liveWorkers = () => Object.values(threads).filter((t) => t.worker && ["running", "background", "idle"].includes(t.worker.state));
const controlView = () => ({ hold: control.hold, main: { busy: !!live.main, pending: control.pending, activity: "" }, agents: { live: liveWorkers().length, cap: 4 } });
const json = (res, code, body) => {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const body = (req) => new Promise((r) => {
  let s = "";
  req.on("data", (c) => (s += c));
  req.on("end", () => {
    try {
      r(JSON.parse(s || "{}"));
    } catch {
      r(null);
    }
  });
});

http
  .createServer(async (req, res) => {
    const u = new URL(req.url, "http://x");
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return json(res, 401, { error: "unauthorized" });
    const p = u.pathname.replace(/^\/app\/v1\//, "");
    const seg = p.split("/").map(decodeURIComponent);
    if (p === "info") return json(res, 200, { name: "Aetheris", version: "mock", owner: "Ari", voice: { tts: false, provider: "" }, discord: true });
    if (p === "status") return json(res, 200, { availability: "dm (normal)", budget: "API spend today $0.42/$10", workers: Object.values(threads).filter((t) => t.worker).map((t) => ({ ...workerView(t.worker), project: t.project })) });
    if (p === "threads") return json(res, 200, { threads: threadList() });
    if (p === "usage" && req.method === "POST") {
      const e = usageChange(await body(req));
      if (e) return json(res, 422, { error: e });
      emit("main", "threads_changed", {}, undefined, false);
      return json(res, 200, { usage });
    }
    if (seg[0] === "search" && req.method === "GET") {
      // GET /app/v1/search: messages (not background inputs) containing q, newest first.
      const q = (u.searchParams.get("q") || "").trim().toLowerCase();
      if (q.length < 3) return json(res, 422, { error: "q needs at least 3 characters" });
      const th = u.searchParams.get("thread");
      const limit = Math.min(50, Number(u.searchParams.get("limit") || 20));
      const hits = events
        .filter((e) => e.kind === "message" && (!th || e.thread === th) && ["user", "assistant"].includes(e.data.role) && String(e.data.text || "").toLowerCase().includes(q))
        .reverse()
        .slice(0, limit);
      return json(res, 200, { events: hits });
    }
    // Guests (docs/guests.md): the web pushes each guest's snapshot; a guest talks to a granted agent in its own
    // thread (project:<agent>) through the guest routes, the acting guest in X-Aetheris-Actor. No rooms: groups are 410.
    // MOCK_NO_GUESTS=1: an orchestrator from before the guests API (the web shows "Backend update pending")
    if (process.env.MOCK_NO_GUESTS === "1" && (seg[0] === "guests" || seg[0] === "guest")) return json(res, 404, { error: "not found" });
    if (seg[0] === "groups") return json(res, 410, { error: "groups and rooms were removed: guests talk in agent threads", see: "/app/v1/guests" });
    if (seg[0] === "guests" && seg.length === 1 && req.method === "GET") return json(res, 200, { guests: Object.entries(guests).map(([id, g]) => ({ id, ...g })) });
    if (seg[0] === "guests" && seg.length === 2 && req.method === "PUT") {
      const created = !guests[seg[1]];
      const snap = await body(req);
      // addresses are unique across guests, as on the orchestrator
      for (const a of snap.addresses ?? []) {
        const other = Object.entries(guests).find(([id, g]) => id !== seg[1] && (g.addresses ?? []).some((x) => x.id === a.id));
        if (other) return json(res, 422, { error: `address ${a.id} belongs to ${other[1].name ?? other[0]}` });
      }
      guests[seg[1]] = snap;
      return json(res, created ? 201 : 200, { ok: true, created });
    }
    if (seg[0] === "guests" && seg.length === 2 && req.method === "DELETE") {
      if (!guests[seg[1]]) return json(res, 404, { error: "unknown guest" });
      delete guests[seg[1]];
      return json(res, 200, { ok: true });
    }
    if (seg[0] === "guest") {
      let actor;
      try {
        actor = JSON.parse(Buffer.from(String(req.headers["x-aetheris-actor"] || ""), "base64url").toString());
      } catch {
        return json(res, 422, { error: "X-Aetheris-Actor must be base64url(JSON)" });
      }
      const gid = String(actor?.type === "guest" ? actor.id : actor?.guest_id ?? "");
      const g = guests[gid];
      if (!g) return json(res, 422, { error: "unknown guest" });
      const mine = (pr) => (g.agents ?? []).includes(pr);
      const full = (pr) => g.full_history === true || (g.full_history ?? []).includes(pr);
      // the guest's view: messages and notices; with full history all of them, else their own exchanges
      const view = (e) => {
        const pr = e.thread.startsWith("project:") ? e.thread.slice(8) : null;
        if (!pr || !mine(pr) || !["message", "notice"].includes(e.kind) || !String(e.data.text || "").trim()) return null;
        if (!full(pr) && String(e.data.guest_id || "") !== gid) return null;
        const own = e.data.source === "group" && String(e.data.guest_id || "") === gid;
        const d = { text: e.data.text, ...(e.kind === "message" ? { role: e.data.role === "assistant" ? "assistant" : "user", actor: e.data.actor ?? { type: e.data.role === "user" ? "owner" : "agent" }, sender_tag: e.data.sender_tag ?? (e.data.role === "user" ? "Ari" : `${threads[e.thread]?.title ?? pr} (agent)`) } : { level: e.data.level || "info" }), ...Object.fromEntries(["to", "addresses", "to_names", "reply_to"].filter((k) => e.data[k] != null).map((k) => [k, e.data[k]])), ...(e.data.client_id ? { client_id: e.data.client_id } : {}), ...(e.data.attachments ? { attachments: e.data.attachments } : {}), ...(own ? { mine: true } : {}) };
        return { id: e.id, ts: e.ts, thread: e.thread, agent: pr, kind: e.kind, data: d };
      };
      const page = (pr) => {
        const before = Number(u.searchParams.get("before") || Infinity);
        const after = Number(u.searchParams.get("after") || 0);
        const limit = Math.min(500, Number(u.searchParams.get("limit") || 200));
        const all = events.filter((e) => e.thread === `project:${pr}` && e.id < before && e.id > after).map(view).filter(Boolean);
        return { events: after ? all.slice(0, limit) : all.slice(-limit), more: all.length > limit };
      };
      if (seg[1] === "threads" && seg.length === 2) {
        return json(res, 200, { threads: (g.agents ?? []).map((pr) => {
          const last = page(pr).events.filter((e) => e.kind === "message").at(-1);
          return { id: `project:${pr}`, agent: pr, title: threads[`project:${pr}`]?.title ?? pr, state: threads[`project:${pr}`]?.worker?.state === "running" ? "working" : threads[`project:${pr}`] ? "idle" : "unknown", history: full(pr) ? "full" : "own", last: last ? { ts: last.ts, preview: String(last.data.text).slice(0, 140), event_id: last.id, sender_tag: last.data.sender_tag } : null, people: (g.addresses ?? []).map((a) => ({ address: a.id, kind: a.kind, name: a.name })) };
        }) });
      }
      if (seg[1] === "threads" && seg[3] === "events" && req.method === "GET") return mine(seg[2]) ? json(res, 200, page(seg[2])) : json(res, 404, { error: "unknown thread" });
      if (seg[1] === "messages" && seg[2] && req.method === "GET") {
        const e = events.find((x) => x.id === Number(seg[2]));
        const v = e && view(e);
        return v ? json(res, 200, { agent: v.agent, event: v }) : json(res, 404, { error: "unknown message" });
      }
      if (seg[1] === "attachments" && seg[2]) {
        const used = events.some((e) => view(e) && (e.data.attachments || []).some((a) => a.id === seg[2]));
        const a = attachments[seg[2]];
        if (!used || !a) return json(res, 404, { error: "unknown attachment" });
        res.writeHead(200, { "content-type": a.meta.mime || "application/octet-stream" });
        return res.end(a.buf);
      }
      if (seg[1] === "threads" && seg[3] === "messages" && req.method === "POST") {
        const pr = seg[2];
        if (!mine(pr)) return json(res, 404, { error: "unknown thread" });
        const b = await body(req);
        if (!b?.text) return json(res, 422, { error: "text (non-empty string) required" });
        const tag = actor.type === "guest_agent" && actor.sign ? `${actor.sign} (via ${actor.name})` : actor.name;
        const atts = Array.isArray(b.attachments) ? b.attachments.map((id) => attachments[id]?.meta).filter(Boolean) : [];
        const thread = `project:${pr}`;
        const e = emit(thread, "message", { role: "user", text: b.text, source: "group", actor, sender_tag: tag, guest_id: gid, client_id: b.client_id, ...(atts.length ? { attachments: atts } : {}) });
        json(res, 202, { ok: true, event_id: e.id });
        const title = threads[thread]?.title ?? pr;
        emit(thread, "worker_state", { state: "running" }, undefined, false);
        await sleep(/#slow/.test(b.text) ? 4000 : 900);
        emit(thread, "worker_state", { state: "idle" }, undefined, false);
        emit(thread, "message", { role: "assistant", text: `Thanks ${tag}. I've noted it; anything that changes the code waits for Ari's approval.`, actor: { type: "agent", id: pr, name: title }, sender_tag: `${title} (agent)`, guest_id: gid });
        emit("guests", "guest_notify", { guest_ids: [gid], agent: pr, title, event_id: e.id + 1, sender_tag: `${title} (agent)`, preview: "Thanks, noted." }, undefined, false);
        return;
      }
      if (seg[1] === "stream") {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
        res.write(": connected\n\n");
        const frame = (e) => {
          if (e.kind === "worker_state" && e.thread.startsWith("project:") && mine(e.thread.slice(8))) return `event: working\ndata: ${JSON.stringify({ ts: e.ts, thread: e.thread, agent: e.thread.slice(8), kind: "working", data: { working: e.data.state === "running" } })}\n\n`;
          const v = e.id != null && view(e);
          return v ? `id: ${v.id}\nevent: ${v.kind}\ndata: ${JSON.stringify(v)}\n\n` : null;
        };
        if (u.searchParams.has("since")) for (const e of events.filter((x) => x.id > Number(u.searchParams.get("since")))) {
          const f = frame(e);
          if (f) res.write(f);
        }
        guestSubs.set(res, frame);
        const ping = setInterval(() => res.write(": ping\n\n"), 15000);
        req.on("close", () => {
          clearInterval(ping);
          guestSubs.delete(res);
        });
        return;
      }
      return json(res, 404, { error: "not found" });
    }
    if (seg[0] === "threads" && seg[2] === "events") {
      const before = Number(u.searchParams.get("before") || Infinity);
      const limit = Math.min(500, Number(u.searchParams.get("limit") || 200));
      const all = events.filter((e) => e.thread === seg[1] && e.id < before);
      return json(res, 200, { events: all.slice(-limit), more: all.length > limit });
    }
    if (seg[0] === "threads" && seg[2] === "messages" && req.method === "POST") {
      const b = await body(req);
      const atts = Array.isArray(b?.attachments) ? b.attachments.map((id) => attachments[id]?.meta).filter(Boolean) : [];
      if (!b?.text && !atts.length) return json(res, 422, { error: "text required" });
      const t = threads[seg[1]];
      if (!t) return json(res, 404, { error: "unknown thread" });
      // surface (docs/protocol.md, "Surfaces"): optional; one of the known values, kept with the message.
      const SURFACES = ["desktop-web", "mobile-web", "mobile-app", "desktop-sidebar", "desktop-app", "launcher-search", "launcher-chat", "voice-assistant"];
      if (b.locked != null && typeof b.locked !== "boolean") return json(res, 422, { error: "locked must be true or false" });
      if (b.surface != null && !SURFACES.includes(b.surface)) return json(res, 422, { error: `surface must be one of ${SURFACES.join(", ")}` });
      const e = emit(seg[1], "message", { role: "user", text: b.text || "", source: "app", client_id: b.client_id, ...(b.surface ? { surface: b.surface } : {}), ...(typeof b.locked === "boolean" ? { locked: b.locked } : {}), ...(atts.length ? { attachments: atts } : {}) });
      json(res, 202, { ok: true, event_id: e.id });
      const actor = t.kind === "project" && b.to !== "aetheris" ? "worker" : "aetheris";
      if (/#silent/.test(b.text || "")) return;
      if (/#stall|#noreply|#lost/.test(b.text || "")) return void quietTurn(seg[1], actor, /#noreply|#lost/.test(b.text), /#lost/.test(b.text));
      if (b.surface === "voice-assistant" && seg[1] === "main") void voiceTurn(b.text || "");
      else void scriptedTurn(seg[1], (b.text || "") + (atts.length ? " image" : ""), t.kind === "project" && b.to !== "aetheris" ? "worker" : "aetheris", /#long/.test(b.text || ""));
      return;
    }
    if (seg[0] === "threads" && seg[2] === "control" && req.method === "POST") {
      const b = await body(req);
      const t = threads[seg[1]];
      if (!t || t.kind === "main") return json(res, 409, { error: "not for main" });
      if (b.action === "interrupt") {
        if (!live[seg[1]]) return json(res, 409, { error: "worker is not running" });
        live[seg[1]].stop = true;
      }
      if (b.action === "pause") t.paused = true;
      if (b.action === "resume") t.paused = false;
      if (b.action === "stop" && t.worker) setWorker(seg[1], { state: "stopped", activity: "", background: { jobs: 0, waiting_on: [] } });
      if (b.action === "archive") { t.archived = true; t.state = "done"; }
      if (b.action === "unarchive") { t.archived = false; t.state = "active"; }
      emit(seg[1], "notice", { text: `${b.action} by the owner`, level: "info" });
      emit(seg[1], "threads_changed", {}, undefined, false);
      return json(res, 200, { ok: true, text: `${b.action}: done` });
    }
    // The owner's controls (docs/protocol.md, "Owner controls"). MOCK_PENDING=<n> starts with n messages waiting.
    if (p === "control" && req.method === "GET") return json(res, 200, controlView());
    if (p === "control/hold" && req.method === "POST") {
      const b = await body(req);
      if (b?.action !== "stop" && b?.action !== "resume") return json(res, 422, { error: "action must be stop or resume" });
      control.hold = b.action === "stop" ? { active: true, since: now(), by: "owner", reason: String(b.reason || ""), source: "flag" } : { active: false, since: null, by: "", reason: "", source: "" };
      emit("main", "control", { hold: control.hold }, undefined, false);
      emit("main", "notice", { text: b.action === "stop" ? "Got it — Aetheris is on hold." : "Got it — Aetheris is back.", level: "info" }, undefined, false);
      // "stop" hard-kills the main turn (docs/protocol.md): report whether one was running
      const killed = b.action === "stop" && !!live.main;
      if (killed) live.main.stop = true;
      return json(res, 200, { ok: true, hold: control.hold, ...(b.action === "stop" ? { killed, tools: 0, dropped: 0 } : {}) });
    }
    if (p === "control/stop-agents" && req.method === "POST") {
      const b = await body(req);
      const ids = liveWorkers().map((t) => t.worker.id);
      if (b?.confirm !== true) return json(res, 409, { error: "confirm: true required", would_stop: ids });
      for (const t of liveWorkers()) setWorker(t.id, { state: "stopped", activity: "", background: { jobs: 0, waiting_on: [] } });
      emit("main", "threads_changed", {}, undefined, false);
      return json(res, 200, { ok: true, stopped: ids, text: `Stopped ${ids.length} agent${ids.length === 1 ? "" : "s"}.` });
    }
    if (p === "control/read-now" && req.method === "POST") {
      const n = control.pending;
      control.pending = 0;
      emit("main", "control", { inbox: { pending: 0, busy: true } }, undefined, false);
      emit("main", "notice", { text: `Got it — reading ${n} waiting message${n === 1 ? "" : "s"} now.`, level: "info" }, undefined, false);
      return json(res, 200, { ok: true, text: `Reading ${n} message${n === 1 ? "" : "s"} now.` });
    }
    if (seg[0] === "questions" && seg[2] === "answer" && req.method === "POST") {
      const b = await body(req);
      const q = questions[seg[1]];
      if (!q) return json(res, 404, { error: "unknown question" });
      if (q.answer) return json(res, 409, { error: "already answered" });
      q.answer = b.answer;
      emit(`project:${q.project}`, "question_answered", { qid: q.qid, answer: b.answer, by: "owner" });
      emit("main", "question_answered", { qid: q.qid, answer: b.answer, by: "owner" });
      return json(res, 200, { ok: true });
    }
    if (p === "attachments" && req.method === "POST") {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const buf = Buffer.concat(chunks);
      const declared = (req.headers["content-type"] || "").split(";")[0];
      const name = decodeURIComponent(req.headers["x-filename"] || "");
      // Like the backend: the type from the bytes (an image or PDF by magic bytes, else UTF-8 text).
      const mime = /^image\/(png|jpeg|webp|gif)$/.test(declared) ? declared
        : buf.subarray(0, 5).toString() === "%PDF-" ? "application/pdf"
        : !buf.includes(0) ? (/\.md$/i.test(name) ? "text/markdown" : /\.csv$/i.test(name) ? "text/csv" : /\.json$/i.test(name) ? "application/json" : "text/plain")
        : null;
      if (!mime) return json(res, 415, { error: "not an image, a PDF or text" });
      if (buf.length > (mime.startsWith("image/") || mime === "application/pdf" ? 10 : 1) * 1024 * 1024) return json(res, 413, { error: "too large" });
      return json(res, 201, { attachment: attach(buf, mime, name || (mime === "text/plain" ? "clipboard.txt" : "image")) });
    }
    if (p === "stt" && req.method === "POST") {
      for await (const _ of req) void _;
      const text = sttQueue.length ? sttQueue.shift() : "this is what you said";
      return json(res, 200, { text, seconds: 2.1, provider: "mock", ...(u.searchParams.get("profile") ? { fallback: false } : {}) });
    }
    if (p === "mock/say" && req.method === "POST") {
      const b = await body(req);
      sttQueue.push(...(Array.isArray(b.texts) ? b.texts : [String(b.text || "")]));
      return json(res, 200, { queued: sttQueue.length });
    }
    if (p === "mock/device-results") return json(res, 200, { results: deviceResults });
    // A long conversation for paging tests: `count` messages in `thread` (oldest first, a second apart); `copied` more
    // appended after them with old times (a history copy-in: high ids, the oldest times).
    if (p === "mock/seed" && req.method === "POST") {
      const b = await body(req);
      const t0 = now() - 86400;
      const add = (i, ts, text) => events.push({ id: nextId++, ts, thread: b.thread, kind: "message", data: { role: i % 2 ? "assistant" : "user", text, ...(i % 2 ? {} : { actor: { type: "guest", name: b.guest || "Guest" }, sender_tag: b.guest || "Guest" }) } });
      for (let i = 0; i < Number(b.count || 0); i++) add(i, t0 + i, `seed ${i + 1}`);
      for (let i = 0; i < Number(b.copied || 0); i++) add(i, t0 - 3600 + i, `copied ${i + 1}`);
      return json(res, 200, { ok: true, last: nextId - 1 });
    }
    // One message as the orchestrator would store it (`data` as is: actor, sender_tag, addresses, to_names, guest_id…),
    // for visual tests of guests' AI messages and agents' pings.
    if (p === "mock/event" && req.method === "POST") {
      const b = await body(req);
      const e = emit(b.thread, b.kind || "message", b.data || {});
      return json(res, 200, { ok: true, id: e.id });
    }
    if (p === "usage" && req.method === "GET") return json(res, 200, { ...usage, candidates: Object.keys(threads).filter((t) => t !== "main").map((t) => t.slice(8)) });
    if (p === "usage/priority" && req.method === "PUT") {
      const b = await body(req);
      if (!Array.isArray(b.projects)) return json(res, 422, { error: "projects must be a list of project names" });
      usage.priority_projects = b.projects;
      usage.priority_chosen = true;
      return json(res, 200, { ...usage, candidates: [] });
    }
    // The device channel (docs/protocol.md, "Device channel"): hello, pings, and a demo request when the
    // device may exec (it is answered through device/results).
    if (p === "device/channel") {
      const id = Number(req.headers["x-aetheris-device-id"]);
      if (!id) return json(res, 400, { error: "no device" });
      const caps = String(req.headers["x-aetheris-device-caps"] || "").split(" ").filter(Boolean);
      const scopes = String(req.headers["x-aetheris-device-scopes"] || "").split(" ").filter(Boolean);
      const scopeOf = { exec: "exec", open_url: "exec", screenshot: "context", clipboard: "context", notify: "notify", ui: "ui", phone: "phone", voice: "chat" };
      const actions = ["exec", "open_url", "screenshot", "clipboard", "notify", "ui", "phone", "voice"].filter((a) => caps.includes(a) && scopes.includes(scopeOf[a]));
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
      const send = (kind, data) => res.write(`event: ${kind}\ndata: ${JSON.stringify({ ts: now(), thread: "device", kind, data })}\n\n`);
      send("hello", { device: { id, name: decodeURIComponent(String(req.headers["x-aetheris-device-name"] || "")), kind: req.headers["x-aetheris-device-kind"], caps, scopes, actions, since: now() }, ping_s: 15 });
      deviceConns.set(id, send);
      deviceActions.set(id, actions);
      const ping = setInterval(() => res.write(": ping\n\n"), 15000);
      req.on("close", () => {
        clearInterval(ping);
        if (deviceConns.get(id) === send) deviceConns.delete(id);
      });
      if (actions.includes("exec")) setTimeout(() => send("request", { rid: "dr_demo" + id, action: "exec", args: { command: "uname -a" }, reason: "Check the kernel version", timeout: 300, ts: now() }), 500);
      return;
    }
    if (p === "device/results" && req.method === "POST") {
      const b = await body(req);
      if (typeof b.rid !== "string" || !["approved", "denied", "error"].includes(b.status)) return json(res, 422, { error: "status must be approved, denied or error" });
      deviceResults.push({ device: Number(req.headers["x-aetheris-device-id"]), ...b });
      return json(res, 200, { ok: true });
    }
    if (p === "devices") return json(res, 200, { devices: [...deviceConns.keys()].map((id) => ({ id })) });
    if (seg[0] === "attachments" && seg[1]) {
      const a = attachments[seg[1]];
      if (!a) return json(res, 404, { error: "unknown attachment" });
      res.writeHead(200, { "content-type": a.meta.mime, "cache-control": "private, max-age=31536000, immutable" });
      return res.end(a.buf);
    }
    if (p === "tts") {
      const b = await body(req);
      // The assistant's voice profile answers with a short tone (a WAV), and says who spoke; plain tts stays off.
      if (b?.profile !== "assistant") return json(res, 404, { error: "voice is off" });
      res.writeHead(200, { "content-type": "audio/wav", "x-aetheris-voice-provider": "mock", "x-aetheris-voice-fallback": "0" });
      return res.end(toneWav(Math.min(2, 0.15 + String(b.text || "").length / 60)));
    }
    if (p === "stream") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
      res.write(": connected\n\n"); // flush the headers now, not at the first ping
      const since = Number(u.searchParams.get("since") || 0);
      if (u.searchParams.has("since")) {
        const back = events.filter((e) => e.id > since);
        if (back.length > 2000) res.write(`event: reset\ndata: {}\n\n`);
        else for (const e of back) res.write(`id: ${e.id}\nevent: ${e.kind}\ndata: ${JSON.stringify(e)}\n\n`);
      }
      subs.add(res);
      const ping = setInterval(() => res.write(": ping\n\n"), 15000);
      req.on("close", () => {
        clearInterval(ping);
        subs.delete(res);
      });
      return;
    }
    json(res, 404, { error: "not found" });
  })
  .listen(PORT, () => console.log(`mock Aetheris backend on :${PORT} (token ${TOKEN})`));

/** The control service stand-in (MOCK_CONTROL_PORT): same token, same state, its own answers. */
const CONTROL_PORT = Number(process.env.MOCK_CONTROL_PORT || 0);
if (CONTROL_PORT) {
  http
    .createServer(async (req, res) => {
      if (req.headers.authorization !== `Bearer ${TOKEN}`) return json(res, 401, { error: "unauthorized" });
      const p = new URL(req.url, "http://x").pathname.replace(/^\/app\/v1\//, "");
      if (p === "control/health" && req.method === "GET") return json(res, 200, { ok: true, service: "control", brain: { fails: 0, healthy: process.env.MOCK_WEDGED !== "1", restarts: 0 } });
      if (p === "control/hold" && req.method === "POST") {
        const b = await body(req);
        if (b?.action !== "stop" && b?.action !== "resume") return json(res, 422, { error: "action must be stop or resume" });
        if (b.action === "resume") {
          control.hold = { active: false, since: null, by: "", reason: "", source: "" };
          emit("main", "control", { hold: control.hold }, undefined, false);
          return json(res, 200, { ok: true, path: "brain", hold: control.hold, text: "Resumed." });
        }
        control.hold = { active: true, since: now(), by: "owner", reason: String(b.reason || ""), source: "flag" };
        emit("main", "control", { hold: control.hold }, undefined, false);
        const running = !!live.main;
        if (running) live.main.stop = true;
        if (process.env.MOCK_WEDGED === "1") {
          return json(res, 200, { ok: true, path: "forced", killed: ["5000"], restarted: true, hold: control.hold,
            text: "The brain didn't answer the stop within 3 s. Killed 1 orchestrator Claude Code process (5000). Hold set. The brain was unresponsive, so it was restarted hard. Agents keep running." });
        }
        return json(res, 200, { ok: true, path: "brain", killed: [], restarted: false, hold: control.hold,
          text: `${running ? "Stopped." : "Stopped (nothing was running)."} Agents keep running. Your next message starts me fresh.` });
      }
      if (p === "control/stop-agents" && req.method === "POST") {
        const b = await body(req);
        const ids = liveWorkers().map((t) => t.worker.id);
        if (b?.confirm !== true && ids.length > 2) return json(res, 409, { error: `This would stop ${ids.length} agents.`, would_stop: ids });
        for (const t of liveWorkers()) setWorker(t.id, { state: "stopped", activity: "", background: { jobs: 0, waiting_on: [] } });
        emit("main", "threads_changed", {}, undefined, false);
        return json(res, 200, { ok: true, path: "brain+sweep", stopped: ids, hosts: [{ host: "main", killed: ids.length, left: 0 }],
          text: `Stopped ${ids.length} agent${ids.length === 1 ? "" : "s"}. Processes killed: main ${ids.length}.` });
      }
      json(res, 404, { error: "not found" });
    })
    .listen(CONTROL_PORT, () => console.log(`mock control service on :${CONTROL_PORT}${process.env.MOCK_WEDGED === "1" ? " (brain wedged: forced stops)" : ""}`));
}
