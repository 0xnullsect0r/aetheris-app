# The app protocol

Two hops, one shape:

```
 Android app ─┐  device token (Bearer adv_…)
              ├──▶ web (Next.js, apps/web) ──▶ Aetheris backend (Python, aetheris/app_api.py)
 browser ─────┘  session cookie                 AETHERIS_APP_TOKEN (Bearer), never leaves the server
```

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
| `message` | yes | `role`: `user` · `assistant` · `system`; `text`; `source`: `app` · `discord` · `voice` · `aetheris` · `worker` · `events`; `client_id` (echo of the sender's id, for `user` from the app); `urgency` (deliveries) |
| `turn_start` | yes | `actor`: `aetheris` or a worker id; `label` (e.g. `builder w1a2b`) |
| `thinking_delta` | no | `block` (index), `text` (the next piece) |
| `text_delta` | no | `block`, `text` |
| `thinking` | yes | `block` (`null` if a worker's block could not be matched to its deltas), `text` (the whole block, summarized by the API), `seconds` |
| `tool_call` | yes | `call_id`, `name`, `input` (object, strings over 64 KB cut), `kind`: `bash` · `tool` · `mcp` · `agent`, `summary` (one line), `parent` (call id of the sub-agent call that made it, or null) |
| `tool_result` | yes | `call_id`, `output` (text, cut at 64 KB), `is_error`, `truncated` |
| `turn_end` | yes | `seconds`, `thinking_seconds`, `tool_calls` (non-bash), `bash_calls`, `status`: `done` · `error` · `interrupted`, `cost_usd` (workers: the session's running total) |
| `question` | yes | `qid`, `worker_id`, `project`, `question`, `options` (strings, may be empty), `urgency`. Sent to the project thread **and** to `main` (same `qid`), as is `question_answered`. |
| `question_answered` | yes | `qid`, `answer`, `by` (`owner` · `aetheris`) |
| `worker_state` | yes | `worker_id`, `project`, `state`, `activity`, `background`, `last_activity` (as on the worker object, "Threads") |
| `notice` | yes | `text`, `level`: `info` · `warn` · `error`; `source`: `worker_note` (a worker's milestone note via `tell_owner`, then also `urgency`: `low` · `normal` · `urgent` · `critical`), absent on the backend's own notices |
| `threads_changed` | no | `{}`: refetch the thread list (sent with `thread: "main"`; it concerns all threads) |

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

## Writing

`POST threads/{id}/messages` `{"text": "…", "client_id": "c-…", "to": "worker" | "aetheris"}` →
`202 {"ok": true, "event_id": 1044}`. The message is stored and echoed as a `message` event with
the same `client_id`; the answer streams in as events. In a project thread, `to` defaults to
`worker` (as writing in a Discord project thread); a text that starts with the wake word (“Aetheris,
…”) or `to: "aetheris"` goes to Aetheris instead, with that thread as context. A paused project is
resumed by a message. If the worker has a pending question, a `worker`-bound message answers it (a bare
option number picks that option). A project without a worker sends the message to Aetheris. In `main`,
`to` is ignored. The turn runs in the background: an unknown thread is `404`, a missing/empty `text` or
a bad `to`/`client_id` is `422`.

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

## Images (attachments)

Images go both ways: the owner sends screenshots to Aetheris or a worker (they reach the model as
real image input, as when pasting an image into Claude Code), and Aetheris and the workers send
images to the owner (they show inline, tap to enlarge and save).

An **attachment** is `{"id": "att_<hex>", "name": "screen.png", "mime": "image/png", "size": 123456,
"width": 1080, "height": 2400}` (`width`/`height` may be null). Types: `image/png`, `image/jpeg`,
`image/webp`, `image/gif`; at most 10 MB each. Stored by the backend under its data directory.

- `POST attachments` with the raw image as the body (`Content-Type` = its type, optional header
  `X-Filename`) → `201 {"attachment": Attachment}`. `413` too large, `415` not an image type.
- `GET attachments/{id}` → the bytes, its `Content-Type`, `Cache-Control: private, max-age=31536000,
  immutable`. `404` unknown.
- `POST threads/{id}/messages` takes `"attachments": ["att_…", …]` (at most 8, uploaded first); `text`
  may then be empty. The echoed `message` event carries the full attachment objects.
- A `message` event's `data.attachments` (any role) is a list of attachments; clients show them under
  the text. A `tool_result` may carry `data.attachments` too (a worker that read an image file); clients
  show them in the expanded timeline.
- Owner images reach the brain as image content blocks of that turn, and a worker as image blocks of
  its stream-json user message. Large images are downscaled by the backend to at most 1568 px on the
  long side before they go to the model (the stored original is kept for the owner).

Agents attaching images:

- **Workers** (Claude Code): the worker MCP tool `send_image(path, caption="", also_main=false)` reads
  a PNG/JPEG/WebP/GIF on the worker's machine and posts it to the API (`POST /attach` with the worker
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

`POST tts` `{"text": "…"}` → `audio/ogg` (Opus; clients should also accept `audio/mpeg`), using the backend's configured voice
(ElevenLabs or local). `404` when voice is off on the backend. Clients only call it when the
owner turned voice replies on in the app's settings (off by default).

## Errors

`401` bad token · `404` unknown thread/question · `409` conflict (state does not allow it) · `422`
bad body · `503` backend not ready. Body: `{"error": "…"}`. The web server answers `502
{"error": "backend unreachable"}` when it cannot reach the backend.

## Web-only endpoints (apps/web)

Not forwarded; the web server answers these itself.

| Route | Who | What |
|---|---|---|
| `POST /api/device/pair` `{"code", "name"}` | anyone with a code | → `{"token": "adv_…", "device": {"id", "name"}, "instance": {"name", "url"}}`. Code: 8 characters from Settings → Phones, single use, 10 minutes. |
| `POST /api/device/pair-code` `{"name"?}` | device | → `{"code", "expiresAt"}`: a pairing code for a companion device (the phone's Set up watch), which pairs through `/api/device/pair` as its own device. Setting the watch up again replaces the device the same phone paired before (and older same-named duplicates). 10 an hour. |
| `GET /api/device/me` | device | → `{"device": {…}, "instance": {…}, "settings": {…}}` |
| `GET /api/instance` | anyone | → `{"name": "Aetheris", "url": "<PUBLIC_URL>", "setup": false, "version": "…"}`. The app checks an entered instance URL with it before pairing. |
| `GET/PUT /api/settings` | owner, device | the owner's app settings: `{"voiceReplies": false, "dictation": false, "showThinking": false, "notifyQuestions": true}` |
| `/api/auth/*`, `/api/account/*`, `/api/devices*` | browser | sign-in, passkeys, TOTP, devices (single user) |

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

`POST /app/v1/usage` `{action}`: `refresh` · `set {percent}` (0–100) · `override {project, hours?=24}` ·
`clear-override {project}` · `clear-queue` · `priorities {projects: [ordered keys]}` (`[]` is a choice
too) → `{"usage": {...}}`, plus `threads_changed`. `422` on bad input.

Clients: desktop web shows a compact widget at the status bar's bottom right (week %, bar with a pace
marker, reset, agent cap, queued) that opens the details and controls; the commands/keys buttons live at
the top right only. Narrow web and the phone show a chip in the list header; the watch appends
"· N% week" to its summary.
