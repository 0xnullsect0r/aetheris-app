# Changelog

Every release of the Aetheris app (Android phone and watch, and the web app), newest first. Each `v*` tag builds
the signed APK, the Play bundles and the `aetheris-web` image (see the README, "Releases"). Items are the commits in
the release, as written when they were made; see `docs/` for how each feature works.

## v0.5.70 (2026-12-28)

- Phone layout: the three-dot menu's Stop items have small icons and one-line labels

## v0.5.69 (2026-12-28)

- Phone (web phone layout and Android): Stop Aetheris and Stop all agents move off the top bar into the three-dot menu; the little square stop button on project rows is gone (stop one agent from inside its project). Android rows now match the browser's: name, time, shared with, what it's doing while working or the last message, then the one status tag
- States: "reviewing" (while Aetheris reviews a result) is shown in blue like the other healthy states; archived projects are grouped into "Done" and "Saved for later" (not finished, picked up later when there is spare usage) when the server says which, each with its status tag

## v0.5.67 (2026-12-28)

- The project status tag comes from the brain: each project's `status` (worked out by the orchestrator by the same rules) is shown as is on the web, the phone, the widget and the watch, so the app and the brain can't disagree; older backends still get the local rules. Two new legal states: "awaiting approval" (verified done, waiting for your approval) and "scheduled" (a timer-driven job), both blue, counted in the status bar and the widget, instead of a red "alert · idle"

## v0.5.66 (2026-12-28)

- Voice assistant (Android): haptics (a tick when it listens, a click when it heard you, a double click when it closes; follows the phone's touch-feedback setting) and real chimes instead of system tones (rising, soft, falling; synthesized, no assets), each with its own setting; "Keep listening after it answers" (4 / 7 / 12 s, 5 s more after a question); your own closing phrases, and built-in ones can be turned off; a voice picker that appears once the server lists voices (GET voices; the choice is sent with each spoken reply)
- Web: the live badge says offline as soon as the device goes offline, instead of reading live until the stall check
- A release watcher checks every 15 minutes that the newest release is live, its APKs download and CI is green (scripts/release-watch.sh, HANDOFF.md)

## v0.5.65 (2026-12-27)

- Web: scrolled lists stay exactly where you left them while rows update: the browser no longer chases a row that moved in the live order (the rail, the phone list and the inspector)

## v0.5.64 (2026-12-27)

- Android phone: a Quick Settings tile "Aetheris": tap to talk to the assistant (also from the lock screen); lit while hands-free is on in the GitHub build; the Play build talks on tap and never lights (no hands-free there). The assistant plan (docs/PLAN-ASSISTANT.md) now has an M4 status table against the code, the decision that hands-free stays GitHub-only for now with a draft Play microphone declaration, and an on-phone acceptance checklist

## v0.5.63 (2026-12-27)

- A separate activity feed: system notices (archived, resumed, stuck or exited agents, relays; `notice` with source "activity") no longer land in the chat. They collect, newest first, in an Activity list: a button with an unread count in the main thread's header on the phone layout, a section in the inspector on desktop, and a sheet from the main conversation's top bar on Android; the watch keeps them out of the chat

## v0.5.62 (2026-12-27)

- Android: the thread list holds still while you scroll it: a status tick no longer re-sorts rows under your thumb (the order on screen is kept while you're scrolled down; rows still update in place; the live order applies again at the top)

## v0.5.61 (2026-12-27)

- The project list no longer jumps while you scroll it: a status tick re-sorted the rows and moved the row you had clicked, and the browser scrolled back to it. Rows now keep a stable place in the page and only their shown order follows activity, in the desktop rail, the phone list, sidebar folders and the inspector's Workers list

## v0.5.60 (2026-12-27)

- Android: Stop Aetheris and Stop all agents retry like the web app: every 5 s when the server can't be reached or times out (up to 12 tries, each allowed 40 s), saying so as they go, then plainly "did NOT get through … nothing was stopped"; a second tap joins the pending stop, and Stop Aetheris ends early once the hold shows up

## v0.5.59 (2026-12-27)

- The brain's "Still working on: …" status shows in the main conversation's status line above the prompt, on the web (phone and desktop) and Android: one line per lane (main, background, voice; background quieter), cleared when the turn ends or after 120 s without an update (the `status` field of the `control` event, docs/protocol.md)

## v0.5.58 (2026-12-27)

- Self-hosted updater: after recreating a service it waits for the new container to be healthy (the web image's health check; a service without one must run 30 s without a restart), and if it isn't within UPDATE_HEALTH_TIMEOUT (180 s) it rolls back to the previous image, says so in its log, and doesn't redeploy that image until a newer one is published; the old image is removed only once the new one is healthy. Existing installs: download the new docker-compose.yml once (docs/troubleshooting.md)

## v0.5.57 (2026-12-27)

- Watch: the tile, complication and home header count running projects ("2 running", "2 agents running"), matching the one project status (working, between turns and restarting all count as running)

## v0.5.56 (2026-12-27)

- Desktop: the project's status tag sits on its own line under the name (the name was squeezed to one letter), the Workers list shows just the tag, and the status bar counts projects by the same status (working, between turns, restarting, blocked, alert) instead of running/background/idle; the tag's detail opens on screen on the phone

## v0.5.55 (2026-12-27)

- One status tag per project, everywhere: the worker-state badge, the run-state chip, the open-question badge and the state dots and words beside a project are replaced by a single tag computed from the brain's data by the same rules on the web, the phone, the widget and the watch (lib/project-status.ts, core/ProjectStatus.kt; both pass spec/project-status-cases.json, so they can't disagree). It reads working (a turn in flight), between turns, restarting, blocked · paused / on hold / no compute / budget / your answer, or archived (approved); tap it for the detail. A project is either archived or running, so idle, suspended, waiting, a violation, or a run state of "archived" without the approved archive show as an alert

## v0.5.54 (2026-12-27)

- Web app: old database copies made before each upgrade are pruned (the newest 5 stay, and the newest from before the groups→grants change, which sidebar folder seeding reads); CI now also tests the self-hosted updater loop

## v0.5.53 (2026-12-27)

- Guest pages reconnect by themselves too: a dropped or silently stalled guest stream (a 502 during a restart, a dead link) reopens with backoff from the newest event, and resumes from the later of its URL and Last-Event-ID instead of replaying from where it first opened; the guest stream sends `event: ping` keep-alives every 15 s with `?ping=1`
- Guests see only what they were granted, even when the orchestrator mislabels an event: events, history pages and read_message are checked against the thread's own agent; an open guest stream ends when the session expires; 10 failed password sign-ins against one name lock that name for 15 minutes from any address
- Stop is sturdier: a second Stop for the same target joins the pending one (one request, one retry loop), retries end when the page closes or the hold shows up on the stream, signed-out/forbidden/5xx answers say what happened instead of "That didn't work.", and a malformed stop request is refused with 400
- Self-hosted updater: updates no longer give the orchestrator empty ./config and ./projects folders (compose now runs against the install folder on the host); the whole install folder is mounted so an edited .env is seen; a bad UPDATE_INTERVAL falls back to 300 s instead of pulling non-stop; logs say what changed or failed; replaced images are removed. Existing installs: download the new docker-compose.yml once and run `docker compose up -d` (docs/troubleshooting.md)

## v0.5.52 (2026-12-27)

- The run-state chip everywhere a project is listed: the desktop web's inspector (its state with the reason below), its Workers list and the stop-all agent list, the command palette's project rows, and the Android quick switcher; the home-screen widget adds a one-line count ("2 running · 1 no compute"). Nothing on older backends

## v0.5.51 (2026-12-26)

- Web app: the live connection mends itself: a dropped or silently stalled event stream (the web server's 502 while the orchestrator restarts, a link that stops delivering, a tab the OS froze) reopens on its own with backoff from the last event id, so no messages are missed and no page refresh is needed; "live" shows only while it is. Uses the backend's keep-alive pings (`ping=1`); against an older backend an idle stream just reopens every 40 s

## v0.5.50 (2026-12-26)

- Watch: why each project is or isn't running: the run-state chip (a coloured dot and a short label: running, starting, no compute, budget, paused, held, archived, violation) leads the project's row in the list, and sits under the title on the project and conversation screens with its reason as a second line; updated live by the `run_state` event, nothing on older backends

## v0.5.49 (2026-12-26)

- Answers to agents' questions are what you chose: a tapped option sends its full text, a typed answer what was typed, and a lone key or bare punctuation is never sent (owner answers were recorded as "?", "/", "K", "n": the desktop web's shortcut keys typed into a focused question input went out with Enter, and Android's notification Answer allowed system-generated smart replies, now off). A question without options offers "Use the recommendation" ("Go with your recommendation.") beside the free-text field, on the web, the phone, the watch and in notifications
- Why each project is or isn't running: the thread list's new `run` field (running, starting, no compute, budget, paused, held, archived, violation) is a small chip in the project's list row and thread header, its reason as the tooltip or secondary line, updated live by the `run_state` event (never shown in the chat); nothing on older backends. Web and Android phone

## v0.5.48 (2026-12-26)

- The main chat shows only real conversation: the orchestrator's internal turns (worker-event briefs, proactive loop ticks, background-job reports, notes from its other lane, and their "Worked for" rows) are hidden, in older history and the offline cache too; worker questions and the orchestrator's replies stay

## v0.5.47 (2026-12-26)

- Stop that works when the orchestrator is wedged: the Stop buttons come from the control service (they no longer vanish when the orchestrator doesn't answer), a stop that can't get through retries every 5 s and says so, a failed stop's message stays until the next action, Stop all agents is never greyed out by a stale agent count, and control requests time out at 32 s
- Android: notifications are posted only when Android allows them (notification permission on Android 13+), instead of being thrown at the system; lint is clean of errors

## v0.5.45 (2026-12-25)

- Android: the sidebar folders (collapsible, nested; e.g. Andrew › Lackner/LGI), as on the web

## v0.5.44 (2026-12-25)

- Sidebar folders (collapsible, nested) are back, without rooms; seeded from the old groups

## v0.5.43 (2026-12-25)

- Guests can write a note to people in an agent's thread: a small "To: <agent> ▾" picker in the composer (the thread's people and their own AI; back to the agent after one send); while the orchestrator is behind, the guest header shows one grey "update pending" instead of red "offline"
- Notifications when a guest or a guest's AI writes in an agent's thread ("Sam → lapboard"): pushed to the owner's devices and shown by the Android app while connected, behind the messages switch
- Guests whose addresses swap (renaming one "Sam" to "Sam 2") sync again: pushes free addresses first and break cycles, where each retry used to clash forever
- Voice: when only "Aetheris" was heard, the listening tone plays and it waits 12 s for the request

## v0.5.42 (2026-12-25)

- Owner controls through the control service: Stop Aetheris and Stop all agents wait up to 25 s for it (its forced paths take ~20 s); a stop that was sent and then timed out is never re-sent to the hung orchestrator ("The control service is still working; check status in a moment"); it falls back to the orchestrator only when the service can't be reached or crashes, and its real answers (a failed resume, a stop that could do nothing, processes left) are shown as they are, failures in red. At phone width the main thread's Stop shows its result below the header; Resume shows the service's own text
- Android: Stop Aetheris, Resume and Stop all agents show the control service's text (it was always "Stopped."/"Resumed."), and an `ok: false` answer is an error, not a success
- Android (phone and watch): an agent's open turn the backend left behind reads as interrupted, as on the web (a later turn of the same agent ended, or the agent isn't working and the turn has been quiet 90 s); re-checked every 30 s
- Web: an Aetheris turn in an agent's thread no longer ends the agent's own open turn
- Android: messages moved from the old rooms sit where they were said (the timeline is ordered by time, then id); "to Sam" on agents' and the owner's messages that name people; a guest's message found by search shows their name, not "YOU"; an agent's ping reads WORKER
- Guests' view: their own AI's messages sit on their side ("Doorbell helper (via Sam's Claude) · AI"), and an agent's reply to their AI says "to your AI" (matched by guest id); an agent's ping no longer repeats its "To: sam" line under the "to …" tag, also in the agent list's preview; the agent list previews the newest message by time
- Guest security: an AI token's name may not claim to be the owner, Aetheris, an agent or a person (plain letters, digits, spaces and . ' _ -); token posts also count against the guest's own daily limit; a long `wait_for_messages` counts as one read; signing out ends a running stream
- Phone-width message headers wrap between words; Settings → Guests: shorter labels, addresses on one line, one "Address taken" sentence
- A malformed `/g/` link goes to the guest's start page instead of an error; the groups migration counts a group without a permission row as the built-in mode (never looser)
- Android: the push distributor's name on Android 10–12; SMS is optional in the GitHub APK's manifest (devices without telephony)
- Docs: guest MCP tools (`list_threads`, `before_id`, `to`), `/api/g/tokens`, the control service (`AETHERIS_CONTROL_URL`, port 8788); guest-facing text says "the owner"
- Tests: owner controls against a mock control service (up, wedged, error, down), real guest-thread events as a fixture, the control-service client, migrated-message paging

## v0.5.41 (2026-12-25)

- Web: the brand is synced to 9ec47aa09238 (the cross-site nav and its project list); no app changes

## v0.5.40 (2026-12-25)

- Guests talk to agents directly, each in the agent's own thread: there are no more groups or shared rooms (Ari, 2026-12-24). Settings → Guests replaces "Guests & groups": per guest the agents they may use, whether they see an agent's whole conversation or only their own exchanges, rules (theirs and per agent), a permissions matrix (default, per agent, per token), their AI's tokens (all their agents or some) and their addresses. Each change sends the guest's snapshot to the orchestrator (`PUT /app/v1/guests/<id>`); against an orchestrator without that API the page says "Backend update pending" and keeps the changes for Sync
- Migration: every guest's groups become grants (the union of their groups' agents, with the same permissions, rules and tokens; full history kept), then the group tables are dropped (the database is backed up first); the server then sends every guest's snapshot to the orchestrator, retrying until it takes them
- Sidebar (desktop and phone-width web): no group tree, room rows or "no agents yet"; an agent shared with guests says "shared with Sam" on its row
- Guest app: a flat list of their agents; `/g/<agent>` opens that agent's thread through the orchestrator's guest routes (old `/g/<group>/<agent>` links redirect); older pages on scroll-up, uploads, attachments and Web Push (an agent answered you, or pinged you in its thread) work as before; a note says when the orchestrator can't list the agents yet
- MCP for a guest's AI: the same five tools over agents instead of rooms: `list_groups` lists the token's agents, `post_message` takes `agent` (and `to` for people's addresses, passed through; the old `to: "<agent>"` still works), `read_messages`/`wait_for_messages` take `agent`, `read_message` finds an id in any of its agents' threads (wake-ups say `agent=<agent> message_id=<id>`); `group` arguments are accepted and ignored; `room`/`aetheris` targets, unknown agents and old room ids get "Rooms were removed: write to an agent in its own thread. Your agents: …"; `wait_for_messages` skips the person's own posts too (`mine`). docs/guest-agent.md has a "What changed for your AI" section
- Guest API: a post may carry `to` (people's addresses, a string or a list) to the orchestrator; `/api/g/me` includes the guest's own addresses; a message naming the viewer's address (also the owner's or an agent's, which have no actor) is tagged "to you"
- Addresses are unique across guests: a later guest with the same name gets `-2`, `-3`… (a name without Latin letters: `guest-<id>`), guests whose address moved (a rename, a new or revoked guest) are sent again, and an orchestrator refusing an address another guest holds shows "Address taken" on the guest's card
- A suspended guest stays on the orchestrator with their addresses and no agents or tokens (only revoking deletes them there)
- `/api/groups/*` and `/api/g/groups/*` answer 410 with a pointer to `/api/guests`; the audit log reads the orchestrator's `guests-audit`; examples in docs and tests use "Sam" instead of a real person's name
- Owner API: `/api/groups` is gone (`/api/guests` has the new actions); `/api/a/threads` marks shared agents with `shared_with` instead of adding `group:<gid>` threads (devices: `?shares=1`, or the old `?rooms=1`); the audit log filters by agent; docs/groups.md is now docs/guests.md

## v0.5.39 (2026-12-25)

- Owner controls (Stop Aetheris, Resume, Stop all agents) go to the orchestrator's separate control service first, so they work while the orchestrator itself is hung; the app falls back to the orchestrator's own route if the control service can't be reached, and shows the measured result as is (what was killed on each host and what is left)

## v0.5.38 (2026-12-25)

- Fixed: an agent the sidebar listed as stopped, suspended or new could still show "working" inside its thread. The backend can leave a turn open (a start that waited for capacity and failed, a kill or restart without a turn end); an agent's open turn now reads as interrupted once the agent isn't working and the turn has been quiet for 90 s, or as soon as a later turn of the same agent has ended, so the thread, its header and Interrupt agree with the list (desktop and phone-width web)
- The thread list is re-read every 20 s while the tab shows (was 5 min), and at once when a thread shows activity while its agent is listed as not working; an unchanged list re-renders nothing
- Sidebar: a palette jump, a reload or the first load brings the selected row into view (nearest edge), without moving a list that already shows it
- e2e: `e2e/rail-nav.mjs` (clicks, polls, palette jump and reload keep the sidebar's place)

## v0.5.37 (2026-12-25)

- Fixed: the sidebar's agent list (desktop web) jumped back toward the top every few seconds while scrolled down, and a collapsed group opened again by itself. Each poll rebuilt the whole group tree; it now updates in place, and the 10 s owner-controls poll no longer re-renders the app when nothing changed
- e2e: `e2e/rail-scroll.mjs` scrolls the sidebar and watches it through several polls; the mock backend takes `MOCK_EXTRA_PROJECTS=N` for a long list

## v0.5.36 (2026-12-25)

- Owner controls moved into the right panel's Thread tab (desktop web): on Aetheris's thread a "Controls" section with status, Stop Aetheris (a hard kill of its current turn, no confirmation; agents keep running; your next message starts it fresh), Resume while on hold, and Stop all agents (always asks first, listing who it will end); on an agent's thread an "Agent" section with its live status and Stop agent (a hard kill of its process tree; your next message resumes it). The buttons, the per-agent square stop and the hold banner are gone from the left sidebar. Phone-width web and Android keep their placement, with the same fixes
- Fixed: Stop all agents with one or two agents running stopped them before the confirmation opened
- Stop Aetheris shows what it did ("Stopped", tool calls aborted, queued messages dropped, or "Nothing was running")
- Guests: conversations longer than 500 events load fully (older pages on scroll-up); past conversations with agents that left a group stay readable (read-only); "to …" tags show names ("to Sam's Claude"), using the orchestrator's `to_names` when present
- Rooms: a guest's AI can sign its posts (`sign`), shown as "<sign> (via <token name>)"; impersonating the owner, the assistant, an agent or a person is refused

## v0.5.35 (2026-12-25)

- Owner controls (web and Android): Stop Aetheris (puts it on hold, after a confirmation) with a banner "Aetheris is on hold — <reason>" and Resume; Stop all agents, which first lists who it will end; "N messages waiting · Read now" in the main conversation; Stop in a running agent's header and on its list row. They work while Aetheris's own turn is hung (plain requests, checked every 10 s) and stay hidden on an orchestrator without them
- Groups: guests see each group's shared room in their tree; the owner's sidebar lists each group's room before its agents and says "no agents yet" for an empty group; messages show whom they're for ("to Sam", "to you") and a guest's message in a project thread is labelled with the sender ("Sam", "Sam's Claude · AI")

## v0.5.34 (2026-12-25)

- Android (GitHub APK): an in-app self-updater. On open and from Settings → About ("Update available: <version>" / "Check for updates") it checks the latest GitHub release, downloads the phone APK, refuses it unless its SHA-256 matches the release's SHA256SUMS, and installs it through Android's installer (one-time "Install unknown apps" permission). The Play build has no self-updater and no install permission; Play updates it

## v0.5.33 (2026-12-25)

- Releases attach the newest APKs under fixed names too (`Aetheris.apk`, `Aetheris-wear.apk`), so `releases/latest/download/Aetheris.apk` always works; the site's "Android APK" button and /test link straight to the APK (and the watch app), with the releases page for checksums and older versions
- Docs: the guests and agent groups plan, as shipped in v0.5.25–v0.5.32 (`docs/PLAN-GUESTS.md`)

## v0.5.32 (2026-12-24)

- "Owner settings" device scope (admin): a paired desktop (eDEX-DE) can manage devices, guests, groups and read the audit log and instance facts (GET /api/owner/instance); passkey-gated to grant, never default; a device can never grant a sensitive scope and can only shorten an expiry

## v0.5.31 (2026-12-24)

- People's addresses in groups: `<name>` (notifies that person) and `<name>-claude` (wakes their own AI's routine, through the orchestrator); the rooms MCP tools list them, accept them as `to`, and read a message by id (read_message)

## v0.5.30 (2026-12-24)

- One agent, one group per person: the admin refuses a change that would give a guest the same agent in two of their groups (and lists any existing clash); every sidebar shows an agent once, under its deepest group

## v0.5.29 (2026-12-24)

- Guests get the owner's full desktop workspace on wide screens (the same components, in guest mode: only their groups' agents, no main chat, controls, commands, usage or voice)

## v0.5.28 (2026-12-24)

- The owner's sidebar shows groups as a tree: each group's agents under it (no longer in the flat Projects list), subgroups nested; the guest app uses the same tree component
- A guest's conversation with an agent is its own thread on the orchestrator (per-agent routes); the rooms MCP tools take an agent

## v0.5.27 (2026-12-24)

- Guests make, rotate and revoke their own Claude (MCP) token in Settings, shown once inside the ready-to-paste `claude mcp add` command; audited, and the owner can still revoke it

## v0.5.26 (2026-12-24)

- Guests get the owner's app layout: a left-nav tree of their groups (subgroups nested in their parent) and agents; each agent is a direct conversation, no addressing
- Groups can sit inside another group (Settings → Guests & groups → Inside group)
- The owner's room view shows the room's agents and members

## v0.5.25 (2026-12-24)

- Guests and agent groups (docs/groups.md): invite people to talk to some of your agents in shared rooms with sender tags; guests sign in with a passkey or password through a single-use invite link and see only their rooms; per-group rules and permissions (allow / ask / deny, enforced by the orchestrator); Settings → Guests & groups and Settings → Audit log; rooms in the owner's chat under Groups
- A guest's own AI can join through an agent token and the rooms MCP server (docs/guest-agent.md)
- The guest app installs to an iPhone's Home Screen and can notify when an agent or the owner replies

## v0.5.24 (2026-12-24)

- Hands-free: hears "Aetheris" right after silence too (a faint noise floor under the microphone input: 9 of 12 test sentences after digital silence instead of 2)

## v0.5.23 (2026-12-24)

- Hands-free: wakes on "Aetheris, <command>" said in one breath (new model, run 7: 92% of the owner's quiet and distant "Aetheris", 88-94% run into a command, 0.09 false wakes an hour); the words straight after the name are kept

## v0.5.22 (2026-12-24)

- Hands-free: steps aside while another app records (dictation such as Wispr Flow, voice notes), so it no longer wakes on them

## v0.5.20 (2026-12-23)

- Assistant: after a reply that asks something, it waits for the answer

## v0.5.19 (2026-12-23)

- Assistant: the reply types out as it is spoken, starting when the voice starts

## v0.5.18 (2026-12-23)

- Hands-free: opens the voice screen even when Android drops the assistant, keeps the words after the name, quieter speech

## v0.5.17 (2026-12-23)

- Hands-free: live debug (tag AetherisWake and Settings → Voice): best score and mic level every 0.5 s, why it isn't listening, mic opened

## v0.5.16 (2026-12-23)

- Hands-free: threshold 0.35 (two chunks in a row) instead of 0.7

## v0.5.15 (2026-12-23)

- Fix: the release build crashed on every start once hands-free listened (R8 renamed ONNX Runtime's classes)
- App: record every crash and recover from a start that keeps crashing

## v0.5.14 (2026-12-23)

- Hands-free: the wake model retrained with Ari's voice; threshold 0.7 with two chunks in a row
- Plan: M0 spike results; status (M1 shipped, M2 hands-free in v0.5.12-v0.5.13)

## v0.5.13 (2026-12-23)

- Hands-free: start where Android allows it, and ask for a tap where it doesn't

## v0.5.12 (2026-12-23)

- Assistant: hands-free "Aetheris" (M2, GitHub build): saying the name opens the assistant, also when locked
- Assistant: notice when Android stops running Aetheris as the assistant, and ask to choose it again

## v0.5.11 (2026-12-23)

- Assistant: failures stay on screen with Try again; an on-phone log to share; the room level from its typical noise

## v0.5.10 (2026-12-22)

- Assistant: a live "what Aetheris is doing" line; the mic no longer cuts off mid-sentence

## v0.5.9 (2026-12-22)

- Assistant fixes: the turn no longer fails on a quiet stream, stt keeps its profile, errors say what failed

## v0.5.8 (2026-12-22)

- Assistant: Phone permissions in Settings (contacts, calls, texts on the GitHub build, Do Not Disturb)
- Assistant: Aetheris as the phone's digital assistant (M1)
- Assistant core: speech chunker, closing phrases, endpointer, confirmation rules, offline intents, with tests
- Web: phone scope and phone/voice device caps; voice-assistant surface; mock backend takes locked
- Plan: the voice assistant plan moves to docs/PLAN-ASSISTANT.md, status APPROVED, BUILDING

## v0.5.7 (2026-12-20)

- Release: PLAY_SKIP=true skips the Google Play upload entirely (phone and watch)
- Web proxy forwards the browser's User-Agent as X-Aetheris-Client-User-Agent
- Surface: one tested body builder for every web send path; a test that every phone send path is tagged

## v0.5.6 (2026-12-20)

- Docs: Surfaces and Deep links in the protocol; the chat UI note for the eDEX-DE launcher
- Mock: accept and keep a message's surface (as the orchestrator will), 422 on an unknown one
- Surface on every message (web: desktop-web/mobile-web, phone: mobile-app); aetheris://thread/<id> deep link

## v0.5.5 (2026-12-20)

- Vendored brand re-synced at aricummings.com 77e8da6 (deploy/tools/brand-sync-all.sh): projects main slate-rain lapboard enclave multiforge aetheris inis blindspot obelisk ghost-kit edex edex-launcher
- Presence: pairing while the app is in front starts the heartbeat at once (phone and watch)

## v0.5.4 (2026-12-20)

- Presence across every client: whoever the owner is using holds the others' notifications

## v0.5.3 (2026-12-20)

- Vendored brand re-synced at aricummings.com 1ab2eea (deploy/tools/brand-sync-all.sh): projects main slate-rain lapboard enclave multiforge aetheris inis blindspot obelisk ghost-kit
- sync-brand --check also fails when the vendored brand is behind the current one (www.aricummings.com/brand.json), so CI and releases can't ship a stale cross-nav; aricummings.com's deploy/tools/brand-sync-all.sh re-syncs every site

## v0.5.2 (2026-12-18)

- Presence: POST /api/device/presence holds phone pushes while the owner chats at a desktop

## v0.5.1 (2026-12-17)

- Devices: a 'ui' channel capability and scope, so Aetheris can drive the eDEX-DE interface
- Protocol: device.id is an integer (with the exact pairing reply); /app/v1 isn't public

## v0.5.0 (2026-12-17)

- Devices for eDEX-DE: kinds and scopes, device channel, presence, usage and stt forwarding, documents

## v0.4.13 (2026-12-17)

- Brand: re-vendor packages/brand at aricummings.com 348ce94, so the cross-nav lists Blindspot and Obelisk

## v0.4.12 (2026-12-16)

- Watch setup replaces the phone's previous watch device; setup card shows "v0.4.11", not "vv0.4.11"
- Demo: infra's long history is 230 short messages, so a screenful doesn't auto-load back to the plan
- Demo and mock: the long infra history is one finished turn (it read as an open, stalled turn)
- Android: fix the build (search jump after its state; nullable id)
- Android: in-thread search finds older messages too (GET /search), and jumps to them

## v0.4.11 (2026-12-16)

- Desktop: search all history from Ctrl+K, not only what's loaded
- Desktop: drag the sidebar and inspector edges to resize them
- Android: worker-events previews in the thread list and watch home; demo shows a ×3 host event

## v0.4.10 (2026-12-16)

- Desktop: a finished turn's tool call with no result reads 'no result', not 'running…' forever

## v0.4.9 (2026-12-16)

- Worker events fold and read better; two-step question keys; palette searches messages

## v0.4.8 (2026-12-13)

- Usage stays current: re-read the thread list every 5 min while visible (web) / while the stream runs (phone)

## v0.4.7 (2026-12-13)

- Site /test: without the sign-up relay, lead with the two working steps instead of a failing form

## v0.4.6 (2026-12-13)

- Weekly usage budget in the app: desktop corner widget, phone chip, ordered priority projects

## v0.4.5 (2026-12-13)

- Web: collapse the brain's worker-events inputs to one line (what happened), open for the full prompt

## v0.4.4 (2026-12-13)

- Web: a Claude-Code-style desktop workspace at 1100 px and wider

## v0.4.3 (2026-12-13)

- Phone Settings: label the versions (Website, Orchestrator) instead of a bare 'Version 0.2.0'

## v0.4.2 (2026-12-13)

- Message receipts and a no-reply nudge on web, phone and watch

## v0.4.1 (2026-12-13)

- Honest worker status: 'background' state; list, header and conversation agree
- Line icon: glyph on 4-44 instead of 2-46, a touch smaller beside the Arcticons pack

## v0.4.0 (2026-12-13)

- Watch round 3 and phone polish

## v0.3.3 (2026-12-13)

- Licence: GNU Affero General Public License v3 everywhere ("Aethero" was a mishearing)

## v0.3.2 (2026-12-13)

- Android: the Line icon is a plain transparent vector, so icon-pack launchers draw it bare

## v0.3.1 (2026-12-13)

- Docs: installing the Wear OS app (Play or adb sideload) and pairing it
- Wear OS round 2: richer, calmer watch app; pair with a code; tile and complication

## v0.3.0 (2026-12-13)

- Release: build, test and publish the Wear OS app; upload it to the wear:Wear alpha track
- Wear OS app; notification Answer/Reply actions; :shared protocol module
- Web: devices can make a companion pairing code (watch setup); pushed questions carry their options

## v0.2.1 (2026-12-13)

- Android (Play): no foreground service; the live connection stays a GitHub-build option

## v0.2.0 (2026-12-13)

- Android: images both ways, archived projects, instant notifications without Google
- Release: a manual run can publish the web image as :edge; protocol notes from the backend
- Push notifications, server side: UnifiedPush with encrypted WebPush, no Google
- Web: images both ways in chat; archived projects
- Protocol: images both ways (attachments) and archived projects

## v0.1.2 (2026-12-13)

- Android: Line icon on a transparent background, at Arcticons' scale and stroke weight
- Release: publish the orchestrator image (ghcr.io/…/aetheris) for the one-compose install
- Docs: the interim standalone deploy of Ari's instance on the web host

## v0.1.1 (2026-12-12)

- Android: offline demo mode; icon switch waits for the app to leave the screen
- Release: Play release status from PLAY_RELEASE_STATUS (draft while the app is new)
- README: the release asset is default.env.example (GitHub drops the leading dot)
- Docs: Ari's instance on the unified stack; one name for the phones page

## v0.1.0 (2026-12-12)

- Android: app icon chooser with an Arcticons-style line icon; themed icons
- Android app: pair with your instance, chat, live turn activity, control
- Project website pages, compose, CI and README
- Web app: single-owner sign-in, paired phones, the app API proxy and the live chat
