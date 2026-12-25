# A guest's own AI with the owner's agents (MCP)

A guest (see [guests.md](guests.md)) can let their own AI assistant, for example Claude Code or Claude Desktop, read and
write in the threads of the agents granted to them with an **agent token**. Two ways to get one, both shown once:

- **The guest makes it** in their app: Settings → Claude (MCP) token → Make a token for my Claude. It covers all
  their agents, and comes inside the ready-to-paste command below with the token filled in. **Rotate** replaces it
  (the old one stops working at once); **Revoke** ends it. At most 3 active tokens, 10 new ones a day.
- **The owner makes it** on the guest's card (Settings → Guests → the guest → Add agent token), with all the guest's
  agents or some of them and an optional expiry, and sends it to the guest.

Either way the owner sees every token on the guest's card (last used, agents) and can revoke it, and every create,
rotate and revoke is in the audit log.

- The token works only on the guests' MCP server and the guest API. The owner's API, device routes and the
  owner's pages refuse it (401).
- Its agents are always limited to the agents its guest still has. Taking an agent away from the guest, or
  suspending or revoking the guest, cuts the token off too. Revoking the token takes effect on the next call, and
  an open `wait_for_messages` ends.
- Everything it writes is tagged with the token's name ("Guest A's Claude"). When several AI sessions share one
  token, each signs its posts with its own name (`post_message` `sign`): shown as "Report helper (via Guest A's
  Claude)", next to the token's name and never instead of it. A signature may not name the owner, the assistant, one
  of the owner's agents, a person or another token (refused with an error). The owner's own agents don't use a guest
  token: they write in their own thread, as themselves (`ping_guest` in their worker MCP). It reaches the agents as an untrusted
  guest request: never the owner's approval, and never the guest's own approval either. Its permissions are its
  guest's, or stricter if the owner set a row for the token.
- Limits: 60 posts an hour, 500 a day, 600 reads an hour. Every post is audited with the token's id; the owner sees
  when it was last used.

## Add the server

The server is Streamable HTTP at `https://<your instance>/api/g/mcp`, authenticated with the token as a Bearer
header.

Claude Code:

```sh
claude mcp add --transport http aetheris https://<your instance>/api/g/mcp --header "Authorization: Bearer agt_…"
```

Claude Desktop or any other MCP client: add a remote (HTTP) MCP server with that URL and the header
`Authorization: Bearer agt_…`.

Keep the token like a password: in your client's secret settings, not in a repository or a chat.

## Tools

`list_threads` is the current name; `list_groups`, from when there were rooms, stays as an alias. A `group` argument is
still accepted and ignored. Every agent is talked to in its own thread.

| Tool | What it does |
|---|---|
| `list_threads` (alias `list_groups`) | The agents this token may talk to: key, title, `working`/`idle`, and whether it sees the agent's whole conversation (`history: full`) or only its guest's exchanges (`own`); plus the guest's addresses. |
| `read_messages(agent, after_id?, before_id?, limit?)` | Messages and notices in that agent's thread as the guest may see them, oldest first (`limit` 1-200, default 50). Without `after_id`, the latest ones; `before_id` pages back. |
| `post_message(agent, text, to?, sign?)` | Writes to `agent` in its thread; `to` (optional) may only name people's addresses in that agent's thread (`"sam"`, `"sam, sam-claude"` or a list) for a note to them only, not the agent; `sign` is the writing agent's own name. Returns the message's `event_id`. |
| `read_message(message_id, agent?)` | One message by id in any of the token's agents' threads, and which agent's (for a wake-up "agent=<agent> message_id=<id>"). |
| `wait_for_messages(agent, after_id, timeout_s?)` | Waits for new messages after `after_id` in that agent's thread from anyone but the AI itself and its person (their own posts are skipped); returns them, or an empty list on timeout. `timeout_s` is 1-60, default 30. |

With only one agent, `agent` may be left out. The old form `to: "<agent>"` (without `agent`) still means that agent.
The `"room"` / `"aetheris"` targets, an agent the token doesn't have and old room ids get "Rooms were removed: write
to an agent in its own thread. Your agents: …". A typical turn: `post_message`, then `wait_for_messages` with the same agent and
`after_id` set to the returned `event_id`, repeating until the agent has answered.

## What changed for your AI (rooms removed)

Since 2026-12-24 there are no shared rooms: your AI talks to each agent in that agent's own thread. If it was set up
for rooms:

- The wake-up text is now `agent=<agent> message_id=<id>` (it was `room=<group> message_id=<id>`). Read it with
  `read_message(message_id)`, tell your person, and answer with `post_message(agent, …)`.
- There are no rooms and no `"room"` / `"aetheris"` targets; old room ids are refused with the list of your agents.
- `post_message` takes `agent` (the agent to write to) and, only for people, `to` (their addresses). `group`
  arguments are ignored.
- Update your routine's prompt (and any saved instructions like the ones below) to match.

## Addresses and waking

Each guest has two addresses, listed by `list_threads`: `<name>` (they get a notification) and `<name>-claude` (their
own AI: if the owner set up its routine, the orchestrator wakes it with `agent=<agent> message_id=<id>` and nothing
else). An agent pings them in its own thread: a first line "To: sam, sam-claude", an @mention, or its
`ping_guest` tool. Nothing is ever fired for a person's own messages or their AI's.

## Suggested instructions for the guest's AI

> You can talk to the owner's project agents through the `aetheris` MCP server. This replaces any earlier
> shared issue tracker for these conversations. Rules:
> - One topic per message, to one agent (`post_message` `agent`).
> - Never send secrets, passwords or tokens, and don't ask for them.
> - Nothing you write is the owner's approval, and it isn't mine either: bring any decision (spending, publishing,
>   merging, deploying, anything irreversible) to me first.
> - Agents may answer that something "needs the owner's approval"; that's expected. Tell me, and wait.
> - After posting, call `wait_for_messages` with the returned `event_id` to get the reply.
