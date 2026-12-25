// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
//
// A stand-in for the orchestrator's control service (aetheris/control_service.py in the backend), run by
// scripts/mock-backend.mjs on MOCK_CONTROL_PORT. Same routes, auth and response shapes as the real one:
//   POST /app/v1/control/hold {action: stop|resume, reason?}
//        stop   -> 200 {ok, path: "brain"|"forced", killed, restarted, hold, text, ...}   (ok: false = it could do nothing)
//        resume -> 200 {ok, path, hold, text}, or 503 {ok: false, path: "forced", error}
//   POST /app/v1/control/stop-agents {confirm}
//        -> 409 {error, would_stop: ["w1 (project)", ...]} past 2 agents without confirm
//        -> 200 {ok, path: "brain+sweep"|"sweep", stopped, would_stop: [], hosts: [{host, before, units, left, killed, agents, error}], pending, text}
//   GET  /app/v1/control/health -> {ok, service: "control", pid, brain: {...watchdog}}
// Bearer AETHERIS_APP_TOKEN: none configured = 404, wrong/missing = 401. Anything else is 404 (so the web app falls back
// to the brain's own route).
//
// Modes (MOCK_CONTROL_MODE, or at run time POST /__mock/control-service {mode} on the mock backend's port):
//   up      the brain answers: the stop goes through it (path "brain")
//   wedged  the brain doesn't answer: processes killed, hold set in the DB, brain restarted (path "forced")
//   error   nothing works: the stop could do nothing (200, ok: false), resume 503, stop-agents leaves a process
//   down    the port is closed (connection refused): the web app falls back to the brain
import http from "node:http";

const BULK_WARN = 2;
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : w.endsWith("s") ? "es" : "s"}`;
const NO_HOLD = { active: false, since: null, by: "", reason: "", source: "" };

/** Starts the stand-in; `deps` is the mock backend's shared state. Returns its admin handle. */
export function startMockControl({ port, token, control, live, threads, liveWorkers, setWorker, emit, now, json, body }) {
  const MODES = ["up", "wedged", "error", "down"];
  let mode = process.env.MOCK_CONTROL_MODE || (process.env.MOCK_WEDGED === "1" ? "wedged" : "up");
  if (!MODES.includes(mode)) mode = "up";
  const hits = { "control/hold": 0, "control/stop-agents": 0, "control/health": 0 };
  const wd = { fails: 0, pid: 4242, cpu: 1.5, healthy: true, last_check: now(), restarts: 0, state: "active" };
  let lastRestart = 0;
  const sockets = new Set();

  const projectOf = (id) => Object.values(threads).find((t) => t.worker?.id === id)?.project ?? "?";

  async function hold(b) {
    if (b?.action !== "stop" && b?.action !== "resume") return [422, { error: "action must be stop or resume" }];
    if (b.action === "resume") {
      if (mode === "error") return [503, { ok: false, path: "forced", error: "The brain didn't answer and the hold couldn't be cleared: database is locked" }];
      control.hold = { ...NO_HOLD };
      emit("main", "control", { hold: control.hold }, undefined, false);
      if (mode === "wedged") return [200, { ok: true, path: "forced", hold: control.hold, text: "Resumed (the brain didn't answer; the hold was cleared in the database)." }];
      return [200, { ok: true, path: "brain", hold: control.hold, text: "Resumed." }];
    }
    const reason = typeof b.reason === "string" && b.reason ? b.reason : "Stop pressed in the app";
    if (mode === "error") {
      wd.healthy = false;
      return [200, { ok: false, path: "forced", killed: [], restarted: false, hold: null,
        text: "The brain didn't answer the stop within 3 s. No orchestrator Claude Code process was running. Couldn't set the hold in the database (database is locked). The brain is unresponsive and restarting it failed: systemctl --user start aetheris exited 1 (Job for aetheris.service failed because the control process exited with error code). Agents keep running." }];
    }
    const running = !!live.main;
    if (running) live.main.stop = true;
    control.hold = { active: true, since: now(), by: "owner", reason, source: "flag" };
    emit("main", "control", { hold: control.hold }, undefined, false);
    if (mode === "wedged") {
      wd.restarts++;
      lastRestart = now();
      return [200, { ok: true, path: "forced", killed: ["5000", "5007"], restarted: true, hold: control.hold,
        text: "The brain didn't answer the stop within 3 s. Killed 2 orchestrator Claude Code processes (5000, 5007). Hold set. The brain was unresponsive, so it was restarted hard. Agents keep running." }];
    }
    const text = `${running ? "Stopped." : "Stopped (nothing was running)."} Agents keep running. Your next message starts me fresh.`;
    return [200, { ok: true, path: "brain", killed: [], restarted: false, hold: control.hold, tools: 0, dropped: 0, brain_killed: running, text }];
  }

  async function stopAgents(b) {
    const running = liveWorkers().map((t) => t.worker.id);
    if (running.length > BULK_WARN && b?.confirm !== true) {
      const ids = running.map((w) => `${w} (${projectOf(w)})`);
      return [409, { error: `This would stop ${ids.length} agents: ${ids.join(", ")}. Confirm to stop them all.`, would_stop: ids }];
    }
    const procs = running.length * 2;
    const left = mode === "error" ? 1 : 0;
    const brainOk = mode === "up";
    for (const t of liveWorkers()) setWorker(t.id, { state: "stopped", activity: "", background: { jobs: 0, waiting_on: [] } });
    emit("main", "threads_changed", {}, undefined, false);
    const host = { host: "main", before: procs, units: running.length, left, killed: procs - left, agents: running, error: "" };
    const bits = [running.length
      ? `main: stopped ${plural(running.length, "agent")} (${plural(procs, "process")} in ${plural(running.length, "unit")}); ${left ? `${plural(left, "process")} LEFT.` : "0 left."}`
      : "main: nothing was running."];
    if (!brainOk) bits.push("(The brain didn't answer in time; the hosts were swept directly.)");
    return [200, { ok: left === 0, path: brainOk ? "brain+sweep" : "sweep", stopped: running, would_stop: [], hosts: [host], pending: false, text: bits.join(" ") }];
  }

  const server = http.createServer(async (req, res) => {
    if (!token) return json(res, 404, { error: "not found" });
    const h = req.headers.authorization || "";
    const tok = h.slice(0, 7).toLowerCase() === "bearer " ? h.slice(7).trim() : "";
    if (!tok || tok !== token) return json(res, 401, { error: "unauthorized" });
    const p = new URL(req.url, "http://x").pathname.replace(/^\/app\/v1\//, "");
    if (p in hits) hits[p]++;
    if (p === "control/health" && req.method === "GET") {
      wd.last_check = now();
      wd.healthy = mode === "up";
      return json(res, 200, { ok: true, service: "control", pid: process.pid, brain: { ...wd, last_restart: lastRestart || null, watchdog: true } });
    }
    if (p === "control/hold" && req.method === "POST") {
      const b = await body(req);
      const [code, out] = await hold(b && typeof b === "object" ? b : {});
      return json(res, code, out);
    }
    if (p === "control/stop-agents" && req.method === "POST") {
      const b = await body(req);
      const [code, out] = await stopAgents(b && typeof b === "object" ? b : {});
      return json(res, code, out);
    }
    json(res, 404, { error: "not found" });
  });
  server.on("connection", (s) => (sockets.add(s), s.on("close", () => sockets.delete(s))));
  const listen = () => new Promise((r) => server.listen(port, () => (console.log(`mock control service on :${port} (${mode})`), r())));
  const close = () => new Promise((r) => {
    server.close(() => r());
    for (const s of sockets) s.destroy();
  });
  if (mode !== "down") void listen();

  return {
    state: () => ({ mode, listening: server.listening, hits: { ...hits } }),
    /** Switch modes; "down" closes the port, anything else (re)opens it. */
    async setMode(next) {
      if (!MODES.includes(next)) return false;
      const was = mode;
      mode = next;
      if (next === "down" && server.listening) await close();
      if (next !== "down" && !server.listening) await listen();
      if (was !== next) console.log(`mock control service: ${was} -> ${next}`);
      return true;
    },
  };
}
