# The Aetheris chat UI, for the eDEX-DE launcher

What to copy so the launcher's chat looks and behaves like the Aetheris apps. The model is the **desktop web
workspace's transcript** (apps/web, ≥ 1100 px): terminal-like, Claude Code in spirit. Look at it live at
aetheris.aricummings.com on a wide window. Source of truth: `apps/web/components/desktop/Transcript.tsx`,
`Prompt.tsx`, `app/desktop.css`, and the brand tokens in `apps/web/vendor/brand/tokens.css`. The launcher is
GPL and must not copy code from this AGPL repo; copy the look and behaviour, from this note.

## Colours (brand tokens; use these values, nothing else)

| Token | Value | Used for |
|---|---|---|
| ink | `#070907` | the ground |
| ink-2 | `#0d100d` | raised: the owner's prompt block, question cards, code |
| ink-3 | `#151914` | badges, chips |
| bone | `#e2dac2` | main text, assistant replies, tool names |
| paper | `#b2ac94` | secondary text, tool arguments and output |
| label | `#8c8972` | metadata: times, "Worker events", hints, the `└` elbow |
| line | `#262a22` | hairlines |
| line-strong | `#5f6357` | borders, the prompt block's left rule |
| accent (Aetheris) | `#4aa8f5` | focus, question border, spinner glyph, status dot |
| accent-bright | `#8dcbfa` | the `>` prompt glyph, the spinner's word, links |
| ok | `#6fbf73` | done / online |
| danger | `#e5705c` | errors, a failed send, urgent |

Square corners everywhere (no radius). 1 px borders. Spacing 4 / 8 / 16 / 24 / 32 px.

## Type

- **IBM Plex Mono** for the transcript frame: prompts, tool lines, output, metadata, the prompt box; 13 px,
  line height 1.55.
- **IBM Plex Sans** for the assistant's prose (markdown): 15 px, line height 1.6, colour bone, lines at most
  ~90 characters.
- Metadata: mono 11 px, letter-spacing 0.04em, colour label.

## The transcript, top to bottom (one turn)

1. **The owner's message**: a block on ink-2 with a 2 px line-strong left rule, padding 8 × 12 px:
   `>` (accent-bright, bold) then the text (bone, 14 px, pre-wrap), the time at the right (label, 11 px).
   Pending: dashed left rule. Failed: danger left rule, and "Not sent · Retry" under it.
2. **Thinking** (if shown): a dim line `✻ Thought for 4 s ▸`, which expands to the thinking text in paper.
3. **Tool steps**, one line each: `●` then the tool name in bone bold and its argument in paper, e.g.
   `● Bash(git status)`, `● Read(apps/web/app/page.tsx)`. Under it, its output: `└` (label) then the first
   3–4 lines in paper, with "… +12 lines (click to expand)" in label italic. Errors in danger. Running: a
   trailing "running…" (label).
4. **The assistant's reply**: `●` (bone) then the markdown body in Plex Sans.
5. **The live line while a turn runs**: `✻ Combobulating… (12 s · 4 tool calls · esc to interrupt)`. The glyph
   cycles `· ✢ ✳ ✶ ✻ ✽ ✻ ✶ ✳ ✢` (about 8 frames a second) in accent. The word in accent-bright changes every
   8 s through Combobulating, Pondering, Noodling, Percolating, Ruminating, Cogitating, Mulling, Tinkering,
   Synthesizing, Marinating, Brewing, Untangling. The parentheses part is label. Quiet for 2 min: a static
   `· Stalled · no activity for 2 min`.
6. **Finished turn summary** (collapsed): `✓ Thought for 4 s, ran 3 tool calls and 1 bash script · 12 s ·
   14:05` in label, from `turn_end` (`seconds`, `thinking_seconds`, `tool_calls`, `bash_calls`).

**Questions** from workers: a card with a 1 px accent border on ink-2, `? Question · project · worker · time`
(label), the question in bone, options as mono buttons `[1] Yes, dev.nullsect0r.aetheris` (ink, line-strong
border, accent-bright on hover), then a `> Or type an answer` field. Answer with `POST questions/{qid}/answer`.

**Worker events** (the brain's background inputs, `role: system`, `source: events`): one collapsed line
`※ Worker events · 14:05 · <what happened>` in label, opening to the full text. Identical ones in a row fold
into one: `※ Worker events · ×3 · 14:05–14:12 · …`.

**Receipts** under the owner's newest message, label 11 px: Sending… → Sent → Seen → nothing once the reply
is there; "No reply yet · Resend" after 45 s without a turn (docs/protocol.md, "Client behaviour: receipts").

**Documents** (PDF, text) are chips: `[PDF] name.pdf 120 KB` (ink-2, line-strong border, mono 12 px). Images
are thumbnails.

## The prompt box

Full width at the bottom, 1 px line border on top, padding 10 × 32 px. Inside: a bordered field (line-strong,
accent-bright when focused) starting with the `>` glyph, multiline, Enter sends, Shift+Enter is a newline, an
image/attach button at the right. Under it in label 11 px: `→ to Aetheris` (who reads it) at the left and
`Enter send · ⇧Enter newline · / commands · ↑ history` at the right.

## Layout for a small launcher panel

- Use only the transcript and the prompt box (no rail, no inspector).
- Keep the 32 px side padding down to 16 px below ~600 px wide.
- New content keeps the view pinned to the bottom unless the owner scrolled up.
- The search bar's one-shot answer ("launcher-search", 1–3 plain sentences) needs no turn chrome: show the
  reply text alone, with a quiet `Open in app` that hands off with `aetheris://thread/main` (the Android app)
  or opens the thread in the full chat.

## What to send

- Every message carries `"surface": "launcher-search"` (search bar) or `"launcher-chat"` (the launcher's chat
  panel). See docs/protocol.md, "Surfaces".
- Presence while the owner uses the launcher's chat (`POST /api/device/presence`): docs/protocol.md,
  "Presence".
