# The app protocol

Two hops, one shape:

```
 Android app ─┐
 Wear OS app ─┤  device token (Bearer adv_…, with scopes)
 desktop ─────┤
              ├──▶ web (Next.js, apps/web) ──▶ Aetheris backend (Python, aetheris/app_api.py)
 browser ─────┘  session cookie                 AETHERIS_APP_TOKEN (Bearer), never leaves the server
```

A **desktop** client (eDEX-DE) uses exactly this protocol: pair (Devices), read and stream threads,
send messages, answer questions; and it keeps a **device channel** open so Aetheris can ask it to run
a command, open a link or share a screenshot, each one approved on the desktop (Device channel).

The web server is the only client of the backend. It authenticates the owner (passkey, password +
TOTP) or a paired device, then forwards `/api/a/<path>` to the backend's `/app/v1/<path>` with the
backend token. Bodies and responses pass through unchanged, so this one document describes both
hops. All JSON, UTF-8. Times are unix seconds (float).

## Threads

A thread is one conversation the owner can read and write to.

| id | What it is |
|---|---|
| `main` | The main conversation with Aetheris (the same history as the Discord DM while Discord is on). |
| `project:<project>` | One project: its worker (planner or builder) and, when addressed, Aetheris. `<project>` is the project's key (the worker's project name, lower-cased and folded by `threads.families`; `title` keeps the display spelling), URL-encoded in paths. |

`GET threads` → `{"threads": [Thread, …]}`, `main` first, then projects by last activity.

```json
{"id": "project:lapboard", "kind": "project", "title": "lapboard", "project": "lapboard",
 "cwd": "~/Projects/lapboard",
 "worker": {"id": "w1a2b", "kind": "builder", "state": "running", "turns": 12, "steps": 340,
            "activity": "9 steps this turn, last activity 0 min ago: `Bash` pnpm test", "task": "…",
            "background": {"jobs": 0, "waiting_on": []}, "last_activity": 1765600000.0},
 "paused": false, "pending_questions": 1,
 "last": {"ts": 1765600000.0, "preview": "Tests pass; pushing v0.18.0", "event_id": 991}}
```

`worker.state`: `running` (a turn in flight) · `background` (process up, no turn in flight, but the
worker has background shell jobs running — CI watches, a build, sleep/poll loops — or had activity in
the last 3 minutes) · `idle` (process up, truly nothing in flight) · `suspended` (no process, resumes
on the next message) · `exited` · `stopped` · `new`. Clients treat a state they don't know like
`idle` (never an error). `worker` is `null` for `main` and for a project without a worker record.

Every worker object (the thread list, the thread snapshot, `GET status` and the `worker_state` event)
also carries:

- `background`: `{"jobs": <int>, "waiting_on": ["cargo test", "gh run watch"]}`: the background shell
  jobs still running (`jobs` may be 0 when the state is `background` only for recent activity) and up
  to 3 short command names.
- `last_activity`: unix seconds (float) of the worker's last activity.
- `activity`: a line for people. Running: ``"9 steps this turn, last activity 0 min ago: `Bash` pnpm
  test"``; background: `"Waiting on cargo test, gh run watch"` or `"Active 1 min ago"`.

What clients show, the same on every screen (web, phone, watch):

| state | list row | thread header | conversation |
|---|---|---|---|
| `running` | the working indicator + `activity` | `RUNNING` | the open turn's spinner; with no open turn in the timeline (it began before the replay window, or `turn_start` was missed) a working row anyway ("Combobulating…" + `activity`), replaced by the real turn when its events arrive and gone when the state leaves `running` |
| `background` | a calm label, "In background · waiting on cargo test" (secondary colour, a slow dot, no spinner) | `WAITING` | a quiet footer: "Waiting on background work: cargo test, gh run watch" (or "Active 1 min ago") |
| `idle` / unknown | "Idle" | `IDLE` | nothing extra |

Counts of agents "working" (watch tile and complication, phone widget) include `running` and
`background`.

**Archived projects.** Each project thread also has `"state"` (the brain's project state: `active`,
`waiting`, `paused` or `done`; `active` when unset) and `"archived": true` when its state is `done`
(Aetheris's "mark done", or the app's archive action). `GET threads` lists archived projects too
(every project the brain has a state for), after the others; clients leave them out of the main list
and show them in an Archived section, from which they can be opened and restored.

**Run state.** Each project thread may also carry `"run": {"state", "reason", "at"}`: why the project is
or isn't running. `state`: `running` (an agent is working) · `starting` (the loop sent it a next step or
resumed it this tick) · `compute` (not running: the machines that run agents (desktop, home server, brain VM) lack headroom) ·
`budget` (the weekly Claude budget is at or over pace) · `paused` (the owner paused it) · `held` (the
owner's emergency hold) · `archived` (done and archived) · `violation` (none of the valid reasons apply;
the loop is fixing it) · `approval` (verified done, waiting for the owner's approval) · `scheduled` (a timer-driven job; `reason` starts with its schedule). `reason` is one plain sentence, `at` unix seconds. Clients fold it into the project's
one status tag (below), `reason` as the tag's detail; an absent `run` (older backends) or an unknown `state` adds
nothing. The `run_state` event updates it live.

**Project status.** Each project thread carries `"status": {kind, label, detail, tone, alert}`, the brain's own
verdict (aetheris/appview.py): clients show it as is. Older backends don't send it; clients then compute it
locally by the same rules. Clients never show `run` and `worker.state` side by side: each project shows ONE status
tag computed from `archived`, `paused`, `pending_questions`, `worker` and `run` by the same rules on every client
(apps/web/lib/project-status.ts, Android core/ProjectStatus.kt; both pass the shared cases in
spec/project-status-cases.json). Kinds: `working` (a turn in flight), `between` (the brain says running, the worker
idles or waits on background work), `restarting` (starting, or the worker exited while running), `blocked`
(paused, held, no compute, budget, or open questions while nothing is in flight: "blocked · your answer"),
`awaiting` ("awaiting approval": verified done, the owner is asked), `scheduled` (a timer-driven job), `archived` (the `archived` flag: approved; a `run` of `archived` without it is an alert), `alert` (anything else: a violation, a suspended worker, idle/waiting/no worker with no run
state). A project is either archived or actively running, so idle, suspended and waiting are never resting states.
The tag is a short label; a tap shows its detail.

## Events

Everything that happens in a thread is an event:

```json
{"id": 1042, "ts": 1765600000.5, "thread": "main", "kind": "tool_call", "turn": "t7f3a",
 "data": {…}}
```

`id` is a strictly increasing integer across all threads; it is present on **persisted** events
and absent on **live-only** events (deltas), which are never replayed. `turn` groups the events of
one turn (one brain turn, or one worker turn from message to result); it is absent on events that
belong to no turn, including the `user`/`system` message that started it (it precedes its
`turn_start`).

| kind | persisted | data |
|---|---|---|
| `message` | yes | `role`: `user` · `assistant` · `system`; `text`; `source`: `app` · `discord` · `voice` · `aetheris` · `worker` · `events`; `client_id` (echo of the sender's id, for `user` from the app); `surface` (+ `surface_inferred: true` when guessed; `user` from the app, see "Surfaces"); `urgency` (deliveries) |
| `turn_start` | yes | `actor`: `aetheris` or a worker id; `label` (e.g. `builder w1a2b`) |
| `thinking_delta` | no | `block` (index), `text` (the next piece) |
| `text_delta` | no | `block`, `text` |
| `thinking` | yes | `block` (`null` if a worker's block could not be matched to its deltas), `text` (the whole block, summarized by the API), `seconds` |
| `tool_call` | yes | `call_id`, `name`, `input` (object, strings over 64 KB cut), `kind`: `bash` · `tool` · `mcp` · `agent`, `summary` (one line), `parent` (call id of the sub-agent call that made it, or null) |
| `tool_result` | yes | `call_id`, `output` (text, cut at 64 KB), `is_error`, `truncated` |
| `turn_end` | yes | `seconds`, `thinking_seconds`, `tool_calls` (non-bash), `bash_calls`, `status`: `done` · `error` · `interrupted`, `cost_usd` (workers: the session's running total) |
| `question` | yes | `qid`, `worker_id`, `project`, `question`, `options` (strings, may be empty), `urgency`. Sent to the project thread **and** to `main` (same `qid`), as is `question_answered`. Clients answer with `POST questions/<qid>/answer`: a tapped option sends its full text, a typed answer what was typed (never a lone character or bare punctuation), and a question without options offers "Use the recommendation" (`"Go with your recommendation."`). |
| `question_answered` | yes | `qid`, `answer`, `by` (`owner` · `aetheris`) |
| `worker_state` | yes | `worker_id`, `project`, `state`, `activity`, `background`, `last_activity` (as on the worker object, "Threads") |
| `notice` | yes | `text`, `level`: `info` · `warn` · `error`; `source`: `worker_note` (a worker's milestone note via `tell_owner`, then also `urgency`: `low` · `normal` · `urgent` · `critical`), `activity` (a system notice for the activity feed, below), absent on the backend's own notices |
| `run_state` | — | `project`, `state`, `reason`, `at` (as the thread's `run`, "Threads"), on thread `project:<key>`: update that project's run state; never a chat item. A `threads_changed` follows. |
| `threads_changed` | no | `{}`: refetch the thread list (sent with `thread: "main"`; it concerns all threads) |

**Activity feed.** The orchestrator's system notices (archived X, resumed, a stuck or exited agent, a raw relay) are
persisted `notice` events on thread `main` with `source: "activity"` and `{text, level, urgency, kind?, push?}`
(`kind` names the notice, e.g. `archived`; `push: true` on `urgent` / `critical` ones, which also push). They are
**never chat items**: clients drop them from the timeline and collect them, from the stream and from history paging of
`main`, into an activity feed, newest first (the web keeps 200; web `lib/timeline.ts` `isActivity`, Android
`core/Activity.kt`). Each entry shows its time and text, toned by `level` (warn, error) and `urgency` (urgent and
critical read as errors). Where: the phone layout's main header has an **Activity** button (with a count of entries
since the feed was last opened) that opens the list under the header; the desktop inspector for `main` has an
Activity section; the Android app's main conversation has an Activity top-bar action opening a sheet; the watch only
keeps them out of the chat. Internal notices (`kind: "background_turn"`, internal text) stay hidden, feed or not.
Other notices (`worker_note`, the backend's own) are unchanged.

Message sources in practice: the owner's own words are `user` with `app` / `discord` / `voice`.
Aetheris's replies are `assistant`/`aetheris`; what it sends the owner outside a reply (notify, the
answer to a batch of worker events, the proactive digest, the welcome-back brief) is
`assistant`/`aetheris` **with** `urgency`. A worker's text is `assistant`/`worker`. What Aetheris writes
*to* a worker (a brief, a follow-up) is `user`/`aetheris` in the project thread. The input of a
background turn (worker events, the proactive audit) is `system`/`events`; such a turn's reply is not a
message itself, only what it delivers is. Text that a code guard sent back to the model before the
owner saw it streams as deltas but never becomes a `message`.

A **bash call** is a `tool_call` whose `kind` is `bash` (Claude Code's `Bash`, or Aetheris's own
shell/ssh tools). Every other call counts as a tool call. The collapsed summary of a turn is built
from its `turn_end`:

> Thought for 12 s, ran 3 tool calls and 1 bash script

Clients show only messages by default. A running turn shows a spinner (“Combobulating…”) and,
behind a toggle, its thinking as it streams. A finished turn collapses to the summary line; tapping
it shows the turn's thinking, every tool call with its input, and every result. Tool inputs and
outputs are fetched with the events; nothing extra is requested on tap.

## Reading

`GET threads/{id}/events?before=<event id>&limit=<n ≤ 500, default 200>` →
`{"events": [Event, …], "more": true}`, oldest first, the `limit` newest events with `id <
before` (no `before`: the newest). Clients page backwards with the smallest `id` they hold.

`GET search?q=<3+ characters>[&thread=<id>][&limit=<n ≤ 50, default 20>]` → `{"events": [Event, …]}`:
`message` events of the owner, Aetheris and the workers (not background `system` inputs) whose text
contains `q`, case-insensitive, **newest first**, across all stored history (or one thread). `422`
when `q` is shorter, `404` for an unknown thread. A client that wants to show a hit outside what it
has loaded pages back with `events?before=` until it holds the hit's `id`. Older backends answer
`404`; clients then search only what they have loaded.

`GET stream?since=<event id>` → `text/event-stream`. First every persisted event with `id >
since` (at most 2000; if there are more, one `reset` event is sent instead and the client reloads
its threads; the `reset` frame carries `id:` = the newest event id, so a reconnect after it does not
reset again, and `data: {"id":…,"ts":…,"thread":"main","kind":"reset","data":{}}`; without `since`
in the query a `Last-Event-ID` header is used), then live events as they happen:

```
id: 1043
event: tool_result
data: {"id":1043,"ts":…,"thread":"project:lapboard","kind":"tool_result","turn":"t9c1d","data":{…}}

event: text_delta
data: {"ts":…,"thread":"main","kind":"text_delta","turn":"t7f3a","data":{"block":1,"text":"On it"}}

: ping
```

Live events carry no `id:` line, so `Last-Event-ID` always names the last persisted event and a
reconnect resumes exactly. A `: ping` comment comes every 15 s. Without `since`, only live events
and events from now on are sent.

The stream opens with `: connected` and `retry: 1000` (EventSource reconnects after 1 s). With
`ping=1` in the query the keep-alive is an `event: ping` frame (`data: {}`) instead of a comment, so
an EventSource client sees it: the web app (`lib/live-stream.ts`) reopens a stream that delivered no
frame for 40 s, and reopens a stream the browser closed for good (a reconnect answered with an
error, e.g. a 502 while the orchestrator restarts) with backoff (1 s, 2 s … at most 10 s), always
from the last event id, then refetches the thread list. The status shows "live" exactly while the
stream is open and delivering.

## Writing

`POST threads/{id}/messages` `{"text": "…", "client_id": "c-…", "to": "worker" | "aetheris", "surface": "desktop-web"}` →
`202 {"ok": true, "event_id": 1044}`. The message is stored and echoed as a `message` event with
the same `client_id`; the answer streams in as events. In a project thread, `to` defaults to
`worker` (as writing in a Discord project thread); a text that starts with the wake word (“Aetheris,
…”) or `to: "aetheris"` goes to Aetheris instead, with that thread as context. A paused project is
resumed by a message. If the worker has a pending question, a `worker`-bound message answers it (a bare
option number picks that option). A project without a worker sends the message to Aetheris. In `main`,
`to` is ignored. The turn runs in the background: an unknown thread is `404`, a missing/empty `text` or
a bad `to`/`client_id`/`surface`/`locked` is `422`. The voice assistant also sends `"locked": true | false`
(is the phone locked?): stored on the event and shown in the brain's `where:` line with the device's name, so a
locked phone doesn't hear private content read aloud.

**Surfaces.** `surface` says where the owner is writing from; the orchestrator stores it on the `message`
event and puts it in the brain's per-turn `where:` line, which also sets the reply style:

| `surface` | Client | Replies |
|---|---|---|
| `desktop-web` | a browser on a desktop | normal |
| `mobile-web` | a browser on a phone | normal |
| `mobile-app` | the Android app | normal |
| `desktop-sidebar` | the eDEX-DE sidebar | compact |
| `desktop-app` | the full desktop app | normal |
| `launcher-search` | the eDEX Launcher search bar ("Ask Aetheris") | 1–3 sentences, plain text, no markdown (shown in a search result) |
| `launcher-chat` | the eDEX Launcher chat sheet | normal |
| `voice-assistant` | the phone's voice assistant (spoken aloud) | 1–3 short spoken sentences: no markdown, lists, code, URLs or emoji |

Optional; old clients keep working. Without it the orchestrator infers one and marks the event
`"surface_inferred": true`: from `X-Aetheris-Surface` if the web server sets it, else
`X-Aetheris-Device-Kind` (`android`/`wear` → `mobile-app`, `desktop` → `desktop-app`), else the browser's
User-Agent (`X-Aetheris-Client-User-Agent`, else `User-Agent`): a mobile UA → `mobile-web`, otherwise
`desktop-web`. A value outside the table is `422`.

### Client behaviour: receipts

Clients tell the owner what happened to what they sent, from the event stream alone (no extra API;
web `lib/receipts.ts`, Android `core/Receipts.kt`, same rules and tests). Under the owner's newest
message in a thread (older ones only when they failed to send), in the secondary text colour, no
banners or sounds:

| state | when | shown |
|---|---|---|
| sending | POSTed, no echo yet | "Sending…" |
| sent | the `message` echo with this `client_id` arrived | "Sent" |
| seen | a `turn_start` in the thread after the echo (in a project thread a worker turn counts too); a turn that answers a `system` input (a background turn) does not | "Seen" |
| replied | an `assistant` message without `urgency` (or a `question`) after the echo, not belonging to a turn that began before it | nothing |
| failed | the POST failed (offline, 5xx) | "Not sent · Retry": the same text again with the **same** `client_id`, so the backend can dedupe |
| no reply | sent, and neither a turn nor a reply within 45 s (`main`) or 90 s (project threads; not while the worker is `running`/`background`) | "No reply yet · Resend" (the same text as a new message) and, in project threads, "Ask Aetheris" (sends `No reply from <project> to: <first 80 chars>` to `main`) |
| stalled | seen, but the turn has had no event (thinking, tool call or result, delta, message) for 120 s (600 s while a tool call is still open, a long build) | "No reply yet · Resend" (and "Ask Aetheris" in project threads); the running turn's spinner becomes a static "Stalled · no activity for 2 min" |
| finished | the turn ended (`turn_end`) with no reply | "Finished without a reply · Resend" |

Everything is computed from event timestamps and the clock on each render, so it survives the app
going to the background, thread switches and reloads; loaded history shows nothing under answered
messages and "No reply yet" under an unanswered last message older than the limit. Any new event of
that turn, or a reply, clears a warning at once. The watch shows only a small "Sent" / "No reply
yet" line under the last own message, with a Resend (or Retry) chip. The mock backend and the
Android demo produce these on purpose: a message containing `#silent` is echoed and never answered,
`#stall` starts a turn with one tool call and result and then goes quiet, `#noreply` ends a turn
without a reply.

`POST threads/{id}/control` `{"action": "interrupt" | "stop" | "pause" | "resume" | "archive" | "unarchive"}` →
`{"ok": true, "text": "…"}`. `interrupt` ends the worker's current turn (the session stays and
resumes with the next message); `stop` stops the worker; `pause`/`resume` as Aetheris's project
pause. `archive` marks the project done (as Aetheris's mark done: its thread leaves the main list,
an idle worker is suspended, the proactive loop leaves it alone); `unarchive` marks it active again.
Not for `main` (409).

`POST questions/{qid}/answer` `{"answer": "…"}` → `{"ok": true}` or `409` (already answered). A bare option
number (`"2"`) picks that option. Control: `interrupt` on a worker that is not running, `pause`/`resume`
on a project that already is/isn't paused, `archive`/`unarchive` on a project that already is/isn't
archived, `archive` while the worker is running (`"worker is running; interrupt or wait"`), and `interrupt`/`stop`
without a worker are `409`.

### Owner controls

Controls over Aetheris itself, for when it is busy, looping or hung. They are plain requests that never depend on the
event stream or on Aetheris's own turn; clients poll `GET control` every 10 s (and when they come back to the front)
and hide the controls while it answers `404` (an older backend). Web `lib/control.ts` and
`components/chat/Controls.tsx`, Android `core/Control.kt` and `ui/ControlViews.kt`, same rules and tests.

| Route | Scope | What |
|---|---|---|
| `GET control` | `status` | `{"hold": {"active", "since", "by", "reason", "source": "flag" \| "directive" \| ""}, "main": {"busy", "pending", "activity"}, "agents": {"live", "cap"}}` |
| `POST control/hold` `{"action": "stop" \| "resume", "reason"?}` | `chat` | → `{"ok": true, "hold": {…}}`. On hold, Aetheris stops what it is doing and takes no new work until resumed. |
| `POST control/stop-agents` `{"confirm": true}` | `chat` | → `{"ok": true, "stopped": [ids], "text"}`. Without `confirm: true` it stops nothing and answers `409 {"error", "would_stop": [ids]}`: clients use that to say who will be stopped before asking. |
| `POST control/read-now` | `chat` | → `{"ok": true, "text"}`: interrupts what Aetheris is doing and answers every waiting message now. |

**The control service.** `control/hold`, `control/stop-agents` and `GET control/health` are sent by the web server to
the backend's control service first (`aetheris/control_service.py`: a tiny process beside the orchestrator serving the
same `/app/v1/control/*` paths with the same Bearer token; `AETHERIS_CONTROL_URL`, default the host of
`AETHERIS_API_URL` on port 8788, its path dropped), with a 25 s timeout for the POSTs (its forced paths take ~20 s) and
5 s for health. The orchestrator's own route answers only when the service couldn't have acted: it can't be reached
(connection refused) or answers `404` (no token configured, or an older one), `405`, `500`, `502` or `504`. Its `401`,
`409`, `422` and `503` (resume failed after it already asked the orchestrator) are passed on. A POST that was sent and
then timed out is not re-sent (it would act twice): `504 {"error": "The control service is still working; check status
in a moment."}`. The response header `x-aetheris-control` says which answered (`service` / `brain`). The control
service asks the orchestrator first and, when it doesn't answer in 3 s or its turn is still running 5 s later, acts on the real processes:

| Route (control service) | What |
|---|---|
| `POST control/hold` `{"action": "stop"}` | → `{"ok", "path": "brain" \| "forced", "killed": [pids], "restarted", "hold", "text"}`. `forced`: the orchestrator's own Claude Code processes were SIGKILLed, the hold set in its database, and (unresponsive: 3 failed health checks in 6 s) the orchestrator restarted hard. `text` says honestly what happened; clients show it as it is. `ok: false` = nothing could be done (`text` says why). |
| `POST control/hold` `{"action": "resume"}` | → `{"ok", "path", "hold", "text"}`; the hold is cleared in the database when the orchestrator doesn't answer. |
| `POST control/stop-agents` `{"confirm"}` | → `{"ok", "path": "brain+sweep" \| "sweep", "stopped": [ids], "hosts": [{"host", "killed", "left"}], "pending", "text"}`: the orchestrator's stop, then every agent process on every worker host killed directly, records marked stopped. `ok: false` = processes are left (`text` names the hosts). `409 {"error", "would_stop"}` as above. |
| `GET control` | → the orchestrator's own answer (plus `"control_service": true`) when it gives one in 2.5 s; else the state from the database: `hold` as usual, `main.busy` false, `agents.live` from the records, `"brain_unreachable": true` and a `text`. The web server sends it here first too (7 s timeout), so the app's Stop buttons (hidden until `GET control` answers) show while the orchestrator is wedged. |
| `GET control/health` | → `{"ok", "service": "control", "brain": {"healthy", "fails", "pid", "cpu", "restarts", "last_restart", …}}` (its watchdog restarts an orchestrator that fails 4 health checks 15 s apart). |

**A stop that can't get through** (the web server unreachable or timed out: status 0, or `502` / `504`) is retried by
the web app every 5 s, up to 12 times, saying so plainly each time ("Stop Aetheris didn't get through (…). Trying again
in 5 s (attempt 2 of 12)…"); repeating a stop is safe. A failed stop's text stays until the next action. After the last
try it says nothing was stopped and points at the out-of-band stop (the backend's `scripts/stop-aetheris`, or
`python -m aetheris.control_service stop` on its machine).

The stream carries `control` events on thread `main` (`{"hold": {…}}` and/or `{"inbox": {"pending", "busy"}}`), which
update the same state sooner, and live-only `notice` events on `main` that acknowledge a control ("Got it — …").

A brain turn running longer than `brain.status_after_s` (10 s) adds a live-only `control` event on `main` with
`{"status": {"key", "text": "Still working on: <activity> (N s)", "elapsed", "activity", "background"}}`, repeated as
it goes (every `brain.watchdog_s`), and `{"status": {"key", "clear": true}}` when the turn ends. Several keys may be
live at once (the owner lane, the background lane, whose text ends " (background)", and the voice lane). It is never in
GET control and never a chat message. Clients keep key → line, drop a key on clear, drop all of them on a `turn_end`
on `main`, and drop a line with no update for 120 s (a lost clear); the main conversation's status line (above the
prompt, with "N messages waiting") shows the newest non-background text, and background lines quieter below it.

What clients show: **Stop Aetheris** (a confirmation, with an optional reason on the web) and **Stop all agents (N)**
(a confirmation that lists the agents from `would_stop`) at the top of the thread list (the web's sidebar; the phone
list); Stop Aetheris in the main conversation's header too; while on hold, a banner "Aetheris is on hold — <reason>"
with **Resume** (the list and the main conversation; the desktop status bar says "on hold"); above the main
conversation's composer, "N message(s) waiting · Read now" while `pending > 0`, and the newest acknowledgement for a
few seconds. A running agent has **Stop** in its thread header and on its list row (`threads/{id}/control`
`{"action": "stop"}`, which ends the agent), each behind a confirmation.

## Attachments (images and documents)

Images go both ways: the owner sends screenshots to Aetheris or a worker (they reach the model as
real image input, as when pasting an image into Claude Code), and Aetheris and the workers send
images to the owner (they show inline, tap to enlarge and save). The owner can also send
**documents**: a PDF, or text (a clipboard snippet, notes, a log, csv, json).

An **attachment** is `{"id": "att_<hex>", "name": "screen.png", "mime": "image/png", "size": 123456,
"width": 1080, "height": 2400}` (`width`/`height` are null for documents and may be null for images).
Stored by the backend under its data directory. Types and caps:

| Kind | `mime` | Cap | How the type is decided |
|---|---|---|---|
| image | `image/png`, `image/jpeg`, `image/webp`, `image/gif` | 10 MB | magic bytes |
| PDF | `application/pdf` | 10 MB | `%PDF-` |
| text | `text/plain`, `text/markdown`, `text/csv`, `application/json` | 1 MB | UTF-8 without NUL bytes; the name's extension (`.md`, `.csv`, `.json`) picks the subtype |

The type always comes from the bytes, never from `Content-Type` or the name alone. A **clipboard
snippet** is a text attachment: upload the text with `X-Filename: clipboard.txt` (the default name for
unnamed text).

- `POST attachments` with the raw file as the body (`Content-Type` = its type; the web server passes
  `image/*` as above, `application/pdf`, `text/plain`, `text/markdown`, `text/csv`, `application/json`
  and `application/octet-stream`; optional header `X-Filename`, URL-encoded) → `201 {"attachment":
  Attachment}`. `413` too large, `415` not a supported type.
- `GET attachments/{id}` → the bytes, its `Content-Type`, `Cache-Control: private, max-age=31536000,
  immutable`. Images are served inline; documents as `application/octet-stream` with
  `Content-Disposition: attachment` (they download). `404` unknown.
- Clients tell documents from images by `mime` (`image/*` or not): documents show as a named chip
  (PDF/TXT, name, size) that downloads or opens in another app. Older clients that render every
  attachment as an image show a broken thumbnail for a document, nothing worse.
- `POST threads/{id}/messages` takes `"attachments": ["att_…", …]` (at most 8, uploaded first); `text`
  may then be empty. The echoed `message` event carries the full attachment objects.
- A `message` event's `data.attachments` (any role) is a list of attachments; clients show them under
  the text. A `tool_result` may carry `data.attachments` too (a worker that read an image file); clients
  show them in the expanded timeline.
- Owner images reach the brain as image content blocks of that turn, and a worker as image blocks of
  its stream-json user message. Large images are downscaled by the backend to at most 1568 px on the
  long side before they go to the model (the stored original is kept for the owner).
- Text reaches the model as a text block (`[Attachment notes.md (text/markdown, 812 bytes)]` and the
  text, at most 100,000 characters). A PDF reaches it as its extracted text (`pdftotext`) when the
  backend has poppler-utils, else as a PDF document block.

Agents attaching images:

- **Workers** (Claude Code): the worker MCP tool `send_image(path, caption="", also_main=false)` reads
  a PNG/JPEG/WebP/GIF on the worker's machine (images only) and posts it to the API (`POST /attach` with the worker
  token, body `{"worker_id", "name", "mime", "data" (base64), "caption", "also_main"}`); it appears as
  an assistant `message` (source `worker`) with the image in the project's thread, and in `main` too
  when `also_main`.
- **Aetheris** (the brain): its `notify` tool takes an optional `image_path` (a file on the worker
  host, fetched over its ssh link); the delivered message carries the image. No new brain tool.

## Other

`GET info` → `{"name": "Aetheris", "version": "…", "owner": "Ari", "voice": {"tts": true,
"provider": "elevenlabs"}, "discord": true}`.

`GET status` → `{"availability": "…", "budget": "API spend today $1.20/$10, month …",
"workers": [ … same objects as Thread.worker, with project … ]}`.

### Voice

`POST tts` `{"text": "…"}` → `audio/ogg` (Opus; clients should also accept `audio/mpeg`), using the backend's configured voice
(ElevenLabs or local). Optional `"voice": id` (one from `GET voices`, planned: docs/PLAN-ASSISTANT.md, M4) asks for that voice; unknown ids are ignored. `404` when voice is off on the backend. Clients only call it when the
owner turned voice replies on in the app's settings (off by default).

With `"profile": "assistant"` (the voice assistant) the backend speaks in the assistant's own voice
(`voice.assistant.*` runtime settings: ElevenLabs, by default George, `eleven_flash_v2_5`; Kokoro `bm_george`
as the fallback) and says who spoke in `X-Aetheris-Voice-Provider` (`elevenlabs`, `kokoro`, …) and
`X-Aetheris-Voice-Fallback` (`1` when it wasn't the configured provider). Without a profile, nothing changes.
The assistant profile applies `voice.assistant.pronounce` (ElevenLabs) or `voice.assistant.kokoro_pronounce`
(Kokoro), "Word=spoken form" pairs, before speaking: by default "Aetheris" is said "uh-THEER-iss" (Kokoro:
"Utheeris"). A provider that refuses (bad key, quota, disabled account) is skipped for 10 minutes. Event streams
start with a `: connected` comment at once, so a client knows the stream is open before the first ping.

`POST stt` with the raw audio as the body (`Content-Type` one of `audio/ogg`, `audio/webm`, `audio/wav`,
`audio/mpeg`, `audio/mp4`, `audio/aac`, `audio/flac` or `application/octet-stream`; at most 10 MB;
`?cleanup=1` for the dictation cleanup pass) → `{"text": "…", "seconds": 4.2, "provider":
"faster-whisper"}`. The backend decodes any format with ffmpeg and transcribes with its configured
speech-to-text (`aetheris/voice.py`: faster-whisper locally by default, or Deepgram, OpenAI, ElevenLabs,
falling back to local on an API error). Under 0.1 s of audio gives `{"text": ""}`. `413` too large,
`415` undecodable audio, `422` empty body, `503` recognition failed. Push-to-talk clients (the desktop)
record, upload and put the text in the message box for the owner to send; like the phone's dictation,
off until the owner turns it on. `?profile=assistant` transcribes with the assistant's provider
(`voice.assistant.stt_provider`, ElevenLabs Scribe by default, local whisper as the fallback) and adds
`"fallback": true | false` to the answer.

### Voice assistant

The Android app can be the phone's digital assistant (hold power, the assist gesture, the launcher shortcut,
over the lock screen too; docs/PLAN-ASSISTANT.md). One conversation:

1. The phone records until the owner stops talking and sends the clip (16 kHz WAV) to `POST stt?profile=assistant`.
2. A closing phrase ("that's all", "thanks", "never mind", "stop", "goodbye") ends it on the phone. Anything else
   goes to `main`: `POST threads/main/messages {"text", "client_id", "surface": "voice-assistant", "locked"}`.
3. The phone follows `GET stream` (no `since`) for that turn: the `turn_start` after its own message's echo, its
   `text_delta`s split into sentences, each spoken through `POST tts {"profile": "assistant"}` while the next is
   fetched, until `turn_end`. A `message` of the turn that didn't stream as deltas is spoken too.
4. Meanwhile it holds the device channel with `caps=phone,voice,open_url`: the brain's `device` tool reaches the
   phone (`phone` actions, `voice` control). Confirmation happens on the phone, by voice (and Yes/No on the
   sheet): calls and texts are read back, need a spoken "yes" and an unlocked phone; deleting alarms asks yes;
   reading notifications needs an unlocked phone; timers, alarms, media, apps, navigation, the flashlight,
   volume, Do Not Disturb and settings panels just happen. An unclear answer or silence is no.
5. It then listens 7 s for a follow-up; silence, a closing phrase, `voice end`, or `voice open_thread` (the app
   opens that thread) ends it.

If the brain can't speak, the phone does (Android text-to-speech). If the message can't be sent, it says "I
can't reach Aetheris right now" and still does timers, alarms, calls, opening apps, the flashlight, media keys
and navigation from a small on-phone grammar (offline recognition, for when `stt` itself is unreachable, is
still to come).

## Errors

`401` bad or expired token · `403` the device lacks the scope (`{"error", "scope"}`) · `404` unknown
thread/question · `409` conflict (state does not allow it) · `422` bad body · `503` backend not ready. Body: `{"error": "…"}`. The web server answers `502
{"error": "backend unreachable"}` when it cannot reach the backend.

## Web-only endpoints (apps/web)

Not forwarded; the web server answers these itself.

| Route | Who | What |
|---|---|---|
| `POST /api/device/pair` `{"code", "name"?, "kind"?}` | anyone with a code | → `{"token": "adv_…", "device": {"id", "name", "kind", "scopes", "expires_at"}, "instance": {"name", "url"}}`. Code: 8 characters from Settings → Devices, single use, 10 minutes. `kind`: `android` (default), `wear`, `desktop`; a code the owner made for a desktop pairs as `desktop`. See "Devices". |
| `POST /api/device/rotate` | device | → `{"token": "adv_…", "expires_at"}`: a new token; the one sent stops working at once. 10 an hour. |
| `GET /api/device/channel?caps=…` | device | the device channel (SSE). See "Device channel". |
| `POST /api/device/results` | device | a device's answer to a channel request. See "Device channel". |
| `POST /api/device/presence` `{"client", "active"}` | device (`status`) | the owner is chatting at this client: phone pushes are held. See "Presence". |
| `POST /api/device/pair-code` `{"name"?}` | device | → `{"code", "expiresAt"}`: a pairing code for a companion device (the phone's Set up watch), which pairs through `/api/device/pair` as its own device. Setting the watch up again replaces the device the same phone paired before (and older same-named duplicates). 10 an hour. |
| `GET /api/device/me` | device | → `{"device": {"id" (integer), "name", "kind", "scopes", "caps", "expires_at"}, "instance": {…}, "settings": {…}}` |
| `GET /api/instance` | anyone | → `{"name": "Aetheris", "url": "<PUBLIC_URL>", "setup": false, "version": "…"}`. The app checks an entered instance URL with it before pairing. |
| `GET/PUT /api/settings` | owner, device (`status` / `chat`) | the owner's app settings: `{"voiceReplies": false, "dictation": false, "showThinking": false, "notifyQuestions": true}` |
| `/api/auth/*`, `/api/account/*` | browser | sign-in, passkeys, TOTP (single user). |
| `/api/devices`, `/api/guests`, `/api/audit`, `GET /api/owner/instance` | browser, or device (`admin`) | devices, guests and the agents granted to them, the audit log, the Settings page's instance facts (`url`, `owner`, `version`, `backend`, `passkeys` ids and names, `totp`, `recoveryLeft`). `GET /api/devices` lists devices with `kind`, `scopes`, `caps`, `online`, `last_seen`, `expires_at`. |
| `PUT /api/device/push`, `GET/DELETE/POST` | device (`notify`) | the phone's UnifiedPush endpoint (docs/push.md). Desktops don't use it. |

Pairing link (QR on the Devices page): `aetheris://pair?server=<PUBLIC_URL>&code=<code>`.

## Usage (weekly budget)

The brain paces the owner's weekly Claude subscription (its usage governor). The `main` thread object
carries it as `"usage"` (absent on older servers; `enabled: false` when the governor is off; clients then
show nothing):

```json
{"enabled": true, "known": true, "level": "yellow", "used": 58.0, "budget": 51.0, "day": 4,
 "resets_at": 1797400800.0, "source": "claude", "fable": 31.0, "as_of": 1797210000.0,
 "max_running": 3, "queued": 1, "queue": [{"kind": "start", "project": "infra", "why": "…", "at": 1797209000.0}],
 "priority_projects": ["lapboard", "enclave"], "priority_chosen": true, "overrides": {"infra": 1797300000.0},
 "non_priority": "run", "budget_paused": [], "throttle_order": [], "line": "…", "error": null}
```

`used` is the week's percent used, `budget` the pace (where usage may be by now), `level` green · yellow ·
orange · red. `priority_projects` is ORDERED (first = most important, throttled last). `priority_chosen`
false means nobody chose yet: clients ask once (first-run card, snoozable).

`GET usage` → the usage object above plus `"candidates": [project names]` (what can be prioritised).
`PUT usage/priority` `{"projects": ["name", …]}` (ordered; `[]` is a choice too) → the same object as `GET
usage`. Both are forwarded by the web server (`/api/a/usage`, `/api/a/usage/priority`; scopes `status` and
`chat`).

`POST /app/v1/usage` `{action}`: `refresh` · `set {percent}` (0–100) · `override {project, hours?=24}` ·
`clear-override {project}` · `clear-queue` · `priorities {projects: [ordered keys]}` (`[]` is a choice
too) → `{"usage": {...}}`, plus `threads_changed`. `422` on bad input.

Clients: desktop web shows a compact widget at the status bar's bottom right (week %, bar with a pace
marker, reset, agent cap, queued) that opens the details and controls; the commands/keys buttons live at
the top right only. Narrow web and the phone show a chip in the list header; the watch appends
"· N% week" to its summary.

## Devices

A paired device is a **phone** (`android`), a **watch** (`wear`) or a **desktop** (`desktop`). Its
token is not owner power: it carries **scopes**, checked by the web server on every request.

| Scope | Allows | Default |
|---|---|---|
| `status` | `info`, `status`, `threads`, `threads/{id}/events`, `search`, `stream`, `usage` (GET), `attachments/{id}` (GET), `voices` (GET), `GET /api/settings` | yes |
| `chat` | `threads/{id}/messages`, `threads/{id}/control`, `questions/{id}/answer`, `attachments` (POST), `tts`, `stt`, `usage` (POST), `usage/priority`, `PUT /api/settings`, `/api/device/pair-code` | yes |
| `notify` | `/api/device/push`; `notify` requests on the device channel | yes |
| `exec` | `exec` and `open_url` requests on the device channel | **no**: granted per device |
| `context` | `screenshot` and `clipboard` requests on the device channel | **no**: granted per device |
| `ui` | `ui` requests on the device channel (drive the desktop's own interface) | **no**: granted per device |
| `phone` | `phone` requests on the device channel (the voice assistant's phone actions: timers, calls, texts, apps, …) | **no**: granted per device |
| `admin` | "Owner settings": `/api/devices`, `/api/guests` (GET, POST), `/api/audit`, `GET /api/owner/instance`, as the owner's browser; signing-in changes (passkeys, password, TOTP) stay browser-only | **no**: granted per device |

Every kind pairs with `chat status notify`. The owner grants `exec`, `context`, `ui` and `admin` per device in Settings →
Devices (desktops only in the UI; `phone` on phones), and turning any of them on needs a fresh **passkey** assertion (purpose
`reauth`; on an instance without a passkey, the password and TOTP code). Removing a scope needs nothing.
A device with `admin` can pair, revoke, change expiry and remove scopes, but adding any of these scopes (to any device,
itself included) answers `403 {"reauth": true}`: only the owner's browser re-authenticates. Its changes are audited as
`device:<id>`. `GET /api/a/threads?shares=1` (any device with `status`; `?rooms=1` too) marks the agents shared with guests (`shared_with`) and their sidebar folders (`folder`).
A missing scope answers `403 {"error": "this device lacks the chat scope", "scope": "chat"}`. The owner's
browser session has every scope. Devices paired before scopes existed keep `chat status notify` (what
they used); watches are marked `wear`.

**Pairing a desktop.** The owner picks "Desktop" in Settings → Devices (optionally a token expiry: 30,
90 or 365 days, else never) and gets a code and QR (`aetheris://pair?server=…&code=…`). The desktop:

1. normalises the instance URL to `https://` and checks `GET /api/instance`;
2. `POST /api/device/pair {"code", "name": "<hostname>", "kind": "desktop"}` → `{token, device: {id, name,
   kind, scopes, expires_at}}`, and keeps the token in the Secret Service. Exactly:

   ```json
   {"token": "adv_…", "device": {"id": 13, "name": "laptop", "kind": "desktop", "scopes": ["chat", "status", "notify"],
    "expires_at": null}, "instance": {"name": "Aetheris", "url": "https://aetheris.example"}}
   ```

   `device.id` is an **integer** (the same in `/api/device/me`, the channel's `hello` and `GET
   /api/devices`); `expires_at` is unix seconds or null;
3. uses `Authorization: Bearer <token>` on `/api/a/*` and `/api/device/*`.

**Expiry and rotation.** `expires_at` (unix seconds, or null) is when the token stops working (`401`).
`POST /api/device/rotate` gives a new token and invalidates the old one at once; an expiring token gets
the same span again from the rotation. A client rotates when it likes (say weekly, or within a week of
`expires_at`) and must store the new token before dropping the old.

**Unpairing.** Removing a device on the website ends its access at once: the next request gets `401`,
and its open device channel and stream close within 20 s. A desktop's own "Unpair" forgets the token
and tells the owner to remove the device on the website (there is no self-revoke endpoint). The channel
also closes when the device's scopes change, so the device reconnects with the new grants.

**Push.** Desktops don't need UnifiedPush or any push server: while the session runs, the desktop holds
`GET /api/a/stream` (all events, for chat and notifications) and its device channel open, and shows
notifications itself. `/api/device/push` is for phones only.

## Device channel

Clients call the web server's routes (`/api/device/*`, `/api/a/*`). The backend's `/app/v1/*` paths are
not served on the public address: there `/app/v1/…` answers `307` to the sign-in page.

One SSE stream per running desktop session, for what Aetheris asks **of** the device. Chat and
notifications still come from `GET /api/a/stream`.

`GET /api/device/channel?caps=exec,screenshot,clipboard,notify,open_url,ui` (device token; `caps` = what
this device can do, any of `exec`, `screenshot`, `clipboard`, `notify`, `open_url`, `ui`, `phone`, `voice`;
unknown ones are dropped; the phone's voice assistant opens it with `caps=phone,voice,open_url` while a
conversation runs). Opening it records
the caps and marks the device **online** (Settings → Devices shows it) until it closes. The web server
forwards it to the backend's `GET /app/v1/device/channel` with `X-Aetheris-Device-Id`, `-Name`, `-Kind`,
`-Scopes` and `-Caps` headers (only the web server can set them: it holds the app token). Events (SSE,
`event: <kind>`, `data` = `{"ts", "thread": "device", "kind", "data"}`), and `: ping` every 15 s:

- `hello` `{"device": {"id", "name", "kind", "caps", "scopes", "actions", "since"}, "ping_s": 15}`, first.
  `actions` = what may actually be asked: a cap the device reported **and** a scope it holds (`exec`,
  `open_url` → `exec`; `screenshot`, `clipboard` → `context`; `notify` → `notify`; `ui` → `ui`; `phone` →
  `phone`; `voice` → `chat`).
- `request` `{"rid": "dr_<hex>", "action", "args", "reason", "timeout", "ts"}`:

  | `action` | `args` | The device |
  |---|---|---|
  | `exec` | `{"command": "…", "cwd"?: "…"}` | shows an approval card with the full command; on approval runs it (a shell), returns stdout/stderr/exit code |
  | `open_url` | `{"url": "https://…"}` or `{"app": "<desktop entry or name>"}` | asks, then opens it |
  | `screenshot` | `{"target"?: "screen" \| "window" \| "region"}` | asks, captures, uploads it (`POST /api/a/attachments`), returns the attachment id |
  | `clipboard` | `{}` | asks, returns the clipboard text |
  | `notify` | `{"title", "body", "urgency"?: "low" \| "normal" \| "high"}` | shows a notice (no approval needed) |
  | `phone` | `{"action": "timer" \| "alarm" \| "call" \| "text" \| "open_app" \| "media" \| "navigate" \| "flashlight" \| "volume" \| "dnd" \| "settings_panel" \| "read_notifications" \| "contacts", …its arguments}`, e.g. `{"action": "timer", "seconds": 600, "label": "tea"}`, `{"action": "call", "contact": "Sam"}`, `{"action": "text", "contact": "Sam", "body": "…"}`, `{"action": "media", "do": "pause"}`, `{"action": "navigate", "to": "home"}` | does it under the assistant's confirmation rules (see "Voice assistant"); returns what was done as `output` (`"Timer set for 10 minutes (tea)"`), `denied` when the owner said no or didn't unlock, `error` with why (`"Several contacts match \"Sam\": …. Ask which one."`) |
  | `voice` | `{"action": "end"}`, `{"action": "open_thread", "thread": "main" \| "project:<name>"}`, `{"action": "ask_unlock"}` | the running voice conversation: end it after this reply, hand off to the app on that thread after this reply (unlocking first), or ask the owner to unlock now |
  | `ui` | `{"command": "<edex-de ipc command>"}`, e.g. `"toggle settings"`, `"show sidebar-left"`, `"preset modern"`, `"state"`, `"screenshot-scene"` | runs the command on its own interface (eDEX-DE's IPC) and returns its JSON reply as `output`; refuses program, power and quit commands with `status: "error"` |

  `reason` is Aetheris's one-line why, for the approval card. `timeout` (seconds, 5–1800, default 300) is
  how long Aetheris waits.
- `cancel` `{"rid"}`: Aetheris stopped waiting (timeout). Close the card; don't run it any more.

**Answer** every request once: `POST /api/device/results` (device token) with

```json
{"rid": "dr_…", "status": "approved", "output": "…", "stderr": "…", "exit_code": 0}
```

`status`: `approved` (done; with the result), `denied` (the owner said no) or `error` (it failed:
`error`). Optional fields: `output`, `stderr` (strings, up to 200,000 characters kept), `exit_code` (int),
`text` (the clipboard), `attachment` (an `att_…` id for a screenshot), `error`, `pattern` (the device's
"always allow" pattern that approved it without asking, for the audit). → `{"ok": true}`; `404` unknown
or finished request, `403` the request went to another device, `422` bad status.

A desktop reports the `ui` cap only while its owner allows it there (eDEX-DE: "Aetheris may drive the eDEX
interface", off by default), and the server sends `ui` requests only with the `ui` scope granted too:
two switches, one on each side. Whether a `ui` request also shows an approval card is the desktop's
choice (its setting); the answer is `approved` (with `output` = the command's JSON reply) or `error`.

Rules: nothing runs without the device's answer (exec is never silent on the server's side), and "always
allow" patterns live on the device, never on the server. Aetheris logs every request and its outcome to
its audit log. `GET /app/v1/devices` (backend only, for the brain) lists online devices: `{"devices":
[{"id", "name", "kind", "caps", "scopes", "actions", "since"}]}`.

## Presence

Notifications follow the owner: whichever client they are actively using right now holds the
notifications on **every other** client. A client's own presence never holds its own notifications.

**Heartbeat.** `POST /api/device/presence` `{"client": "<name>", "active": true}` about every 60 s while
the owner is actively using that client, and `{"client": "<name>", "active": false}` once when they stop.
Authentication: a device token (`status` scope), or the owner's browser session (the web app). A
heartbeat holds the others for **3 minutes**; `active: false` releases at once. Default-safe: kept in
memory, so no heartbeat (or a server restart) means every client notifies as before.

| Client | `client` | Active while |
|---|---|---|
| Android app | `android` | the app is in the foreground (screen on) |
| Web app | `web` | the tab is visible, focused and touched (keys, pointer, scroll) in the last 2 minutes; a closing tab sends `active:false` with `sendBeacon` (a `text/plain` JSON body is accepted) |
| eDEX-DE chat | `edex` | the chat panel is on screen and the owner is at the machine (any input, with the compositor's idle watch) |
| Wear OS app | `wear` | the watch app is on screen |
| any later client | its own name | it decides; the rule is "the owner is looking at it and using it" |

**Answer** (to `POST` and to `GET /api/device/presence`, which changes nothing):

```json
{"ok": true, "hold": true, "held_until": 1797600180, "pushes_held_until": null,
 "active": [{"client": "web", "kind": "browser", "device_id": null, "self": false, "until": 1797600180}]}
```

- `hold`: this client should hold its own notifications now (another client is active), until
  `held_until` (unix seconds).
- `pushes_held_until`: until when **this caller's** heartbeats hold the others (unix seconds, or null).
  It keeps the meaning eDEX-DE 4.7+ reads.
- `active`: who is active (`kind` is the device kind, or `browser`; `self` marks this caller's entries).

**What holds where.**

- **Server pushes** (UnifiedPush to phones and watches): each device is skipped while another client
  is active. The events still reach every app's stream; only the push is skipped.
- **Notifications a client makes itself** must ask: the Android app's live connection and its
  15-minute check, the watch's own check, and eDEX-DE's toasts. They call `GET /api/device/presence`
  (or use the last heartbeat answer) and skip the notification while `hold` is true. Cache an answer
  for up to ~20 s, and treat a stale one as expired at `held_until`. An unreachable server or an
  unreadable answer means **notify** (default-safe).
- **The device channel** carries a `presence` event, one when the channel opens and one whenever this
  device's `hold` changes (someone became active, stopped, or expired):
  `event: presence`, `data: {"ts", "thread": "device", "kind": "presence", "data": {<the answer above>}}`.
  A desktop uses it to hold its toasts without polling.
- The web app shows no notifications of its own; it only reports presence.

`422` on another body, `401` without a token or session, `403` for a device without `status`.

## Surfaces

Every message a client sends carries where the owner wrote it: `POST threads/{id}/messages` with
`"surface": "<value>"`. The orchestrator validates it against this list, shows it in its "where:" context
line and stores it with the message (the echoed `message` event carries it). It's optional: a client without
a surface of its own (the watch) sends none, and a server without surface support ignores it.

| `surface` | Client |
|---|---|
| `desktop-web` | the web app in a desktop browser |
| `mobile-web` | the web app in a phone or tablet browser (User-Agent Client Hints `mobile`, or a mobile UA string), or in a window narrower than 768 px |
| `mobile-app` | the Android app |
| `desktop-sidebar` | eDEX-DE's chat sidebar |
| `desktop-app` | a full desktop chat app (eDEX-DE's chat window) |
| `launcher-search` | the eDEX-DE launcher's search bar (a one-shot question; the answer is 1–3 plain sentences) |
| `launcher-chat` | the eDEX-DE launcher's chat panel |

Without a `surface` in the body, the orchestrator infers one (and marks it `surface_inferred`): from an
`X-Aetheris-Surface` header, else the device kind (android/wear → `mobile-app`, desktop → `desktop-app`), else the
browser's User-Agent, which the web server forwards as `X-Aetheris-Client-User-Agent`. An unknown value → `422`
(checked before anything is stored).

The web app decides per message (a window can be resized); `apps/web/lib/surface.ts`. The Android app sends
`mobile-app` on every message, including replies from a notification. Other clients send their own value; a
client that gets `422` for an unknown field (an older server) may resend without it.

## Deep links

The Android app opens a thread from a link, landing on that thread scrolled to the newest message, whether it
is already open or cold-started:

- `aetheris://thread/<id>`: `<id>` is `main` or `project:<name>`, raw or URL-encoded
  (`aetheris://thread/project%3Alapboard`). The eDEX-DE launcher's "Open in app" sends it as an explicit
  `ACTION_VIEW` intent to `dev.nullsect0r.aetheris`; search-bar questions go to `main`, so in practice it is
  `aetheris://thread/main`.
- `aetheris://open?thread=<id>`: the older form (the watch's "Open on phone"), still accepted.
- `aetheris://pair?server=<url>&code=<code>`: pairing (see "Devices").

Anything that isn't a thread id (`main` or `project:<name>`) is ignored.

## Guests

See [guests.md](guests.md) for the feature. There are no groups or rooms (2026-12-24): a guest is granted agents and
talks to each in that agent's own thread (`project:<agent>`). The web app is the source of truth for guests, their
grants, permissions and agent tokens; the orchestrator keeps a snapshot per guest.

### Orchestrator endpoints (`/app/v1`, the app token)

| Route | What |
|---|---|
| `PUT guests/{id}` | The guest's snapshot (orchestrator `groups.validate`): `{name, agents: [project], full_history: [project] \| true, addresses: [{id, kind: person\|ai, name}], tokens: [{id, name, agents?}], rules, agent_rules: {project: rules}, permissions: {default: {action: mode}, agents: {project: {…}}, tokens: {id: {…}}}}`. `id` (the web's guest id, e.g. `1`) matches `^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$`. Agents may be projects that don't exist yet; a token without `agents` has all of the guest's. 201 when new, 200 after; 422 when an address belongs to another guest. |
| `DELETE guests/{id}` | The guest is removed (also when suspended or revoked here): queued messages and pending approvals are cancelled; what they wrote stays in the threads. 404 `unknown guest` when not there. |
| `GET guests`, `GET guests/{id}` | The snapshots, each with `agents_info: [{project, title, state, thread}]`. |
| `GET guest/threads` | With `X-Aetheris-Actor` (below): the caller's agent threads `[{id: "project:<agent>", agent, title, state: working\|idle\|unknown, history: full\|own, last, permissions, people: [{address, kind, name}]}]`. |
| `GET guest/threads/{agent}/events?before&after&limit` | The caller's view of that thread (`message` and `notice` only, fixed fields, secrets redacted): everything with full history, else their own exchanges and what pings them. `{events, more}`. |
| `GET guest/threads/{agent}/events/{id}`, `GET guest/messages/{id}` | One event as the caller sees it (the second searches all their threads and says which `agent`; old room ids map to their new ids). |
| `POST guest/threads/{agent}/messages` | `{text, to?, client_id?, attachments?}`: a guest's message in the agent's thread, relayed to the agent in the untrusted guest envelope. `to`: people's addresses for a note to them only. 202 `{ok, event_id}`. |
| `GET guest/attachments/{att}` | An attachment, only if a message the caller sees uses it. |
| `GET guest/stream?since=<id>` | SSE: the caller's threads, in their view (`message`, `notice`, `working` `{working}`, `reset`). |
| `GET turn-policy?worker=` / `POST turn-policy/consume` | For the PreToolUse hook: the current turn's guest origin (`guest:<id>@<agent>`), permissions and grants. |
| `GET guests-audit?after=<ts>` (also `groups-audit`) | Guest audit entries: snapshots, blocked tool calls, redactions, approvals, injection flags, pings, wake-ups. |
| `* groups`, `* groups/…` | 410 Gone. |

`X-Aetheris-Actor: base64url(JSON)`: `{"type":"guest","id","name"}` or `{"type":"guest_agent","id","name","guest_id",
"sign"?}`; the orchestrator takes names from its snapshot. A guest's message in a project thread is a `message` with
`role: user`, `source: group`, `actor`, `sender_tag` ("Sam", "Report helper (via Sam's Claude)"), `guest_id`;
messages emitted while that guest's turn runs carry `guest_turn: {guest_id, turn}` (and an agent reply `reply_to`). A
message by an agent, Aetheris or the owner that names guests' addresses ("To: sam, sam-claude" as its first line,
@sam, the worker's `ping_guest`) gets `addresses` and `to_names`; the orchestrator then wakes the AI addresses and
emits a live `guest_notify` `{guest_ids, agent, title, event_id, sender_tag, preview}` on thread `guests` (also when a
guest's turn is answered), which the web app turns into Web Push. Clients label a guest's message with its sender and
tag whom a message is for ("to Sam", "to you": lib/timeline.ts `toTag`).

### Owner (web)

- `GET /api/a/threads` (a browser; a device with `?shares=1`, or the older `?rooms=1`) marks each project thread a
  guest is granted with `shared_with: ["Sam"]` (active guests' names), and each one in a sidebar folder with
  `folder: {id, path, ids}` (docs/guests.md, "Sidebar folders"). There are no room threads.
- `GET /api/guests`: the admin page's state (guests with `agents: [{project, rules, full_history}]`, `rules`,
  `permissions`, `addresses`, open invite, tokens with `agents` (null: all), sync state; known projects, actions,
  built-in defaults, `backend`: `ok`, `pending` (an orchestrator without `/app/v1/guests` yet) or `down`).
  `POST /api/guests` `{action}`: `create {name, email?, agents}` (returns the invite `url`, shown once), `rename`,
  `agents {id, projects}`, `history {id, project, full}`*, `rules {id, rules}`*, `agent-rules {id, project, rules}`*,
  `permission {id, subject: default|agent:<project>|token:<id>, perm, mode|null}`*, `invite {id}` (a new link),
  `revoke-invite`, `suspend`, `reactivate`, `revoke`*, `token-create {id, name, agents: [project]|null, ttlDays?}`*
  (returns the `agt_…` token, shown once), `token-agents {token, agents|null}`*, `token-revoke`*, `sync {id?}`. Each
  change pushes the guest's snapshot; the response says `synced`.
- `POST /api/reauth` `{step: "options"}` then `{step: "confirm", response | password, code?}`: the confirmation the
  starred actions need (10 minutes per browser session; 403 `{reauth: true}` without it).
- `GET /api/audit?guest&agent&before&limit&format=csv`: the audit log (this server's entries merged with
  `guests-audit`).

## Guest API

Guests (their cookie, `ae_guest`) and their agent tokens (`Authorization: Bearer agt_…`) use only these routes. An
agent the caller isn't granted is a 404. Owner routes, device routes and `/api/a/*` answer 401 to both.

| Route | What |
|---|---|
| `POST /api/g/auth/invite` | `{token}`: who it's for and their agents (keys); `{token, accept: true}`: spends it, resets credentials, signs in. |
| `POST /api/g/auth/passkey/register-options`, `…/register` | A signed-in guest adds a passkey. |
| `POST /api/g/auth/passkey/options`, `…/login` | Passkey sign-in (discoverable). |
| `POST /api/g/auth/password` | A signed-in guest sets a password (10+ characters). |
| `POST /api/g/auth/login` | `{name, password}`. 10 tries per 15 minutes per address. |
| `POST /api/g/auth/logout` | |
| `GET /api/g/me` | `{guest: {id, name}, agent: {id, name} \| null, agents: [{project, title, state, history, people}], backend}`; `state` is `working` or `idle`; `backend` is `ok`, or `pending`/`down` when the orchestrator can't list them (then they come by key). |
| `GET /api/g/agents/{agent}/events?before&after&limit` | The caller's view of that agent's thread. |
| `POST /api/g/agents/{agent}/messages` | `{text, client_id?, attachments?, sign?, to?}`: to that agent, in its thread; `to` is people's addresses in that thread, for a note to them only. Guests: 30 per 10 minutes, 300 a day; tokens: 60 an hour, 500 a day. |
| `GET /api/g/stream?after=<id>` | SSE, the caller's agent threads (`message`, `notice`, `working`, `reset`). |
| `POST /api/g/uploads` | Raw bytes (images, PDF, text; 10 MB, 20 a day); returns the attachment. |
| `GET /api/g/files/{att}` | An attachment of a message the caller sees. |
| `GET /api/g/tokens`, `POST /api/g/tokens` | Signed-in guests only: their own MCP tokens (`{tokens, mcp}`); `{action: "create", name?}` / `{action: "rotate", id}` / `{action: "revoke", id}` (create and rotate return the token once). |
| `* /api/g/groups/…` | 410 Gone, every method and path (groups and rooms were removed). |
| `GET /api/g/push`, `POST /api/g/push` | Guests only: the VAPID key; `{action: "subscribe", subscription}` / `{action: "unsubscribe", endpoint}`. |
| `/api/g/mcp` | The MCP server (Streamable HTTP), agent tokens only: `list_threads` (alias `list_groups`; the token's agents), `read_messages(agent, after_id?, before_id?, limit?)`, `post_message(agent, text, to?, sign?)`, `read_message(message_id, agent?)`, `wait_for_messages(agent, after_id, timeout_s?)` ([guest-agent.md](guest-agent.md)). |

Guest pages: `/invite/<token>`, `/g/login`, `/g` (the guest's agents), `/g/<agent>` (that agent's thread; an old
`/g/<group>/<agent>` link redirects there), `/g/account`; the guest app's manifest is `/g/manifest.webmanifest` (start
`/g`) and its service worker `/g/sw.js` (scope `/g/`).
